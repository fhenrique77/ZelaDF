"""Bound request buffering before routing; never log or echo request data."""
import asyncio
import os
import re

from photo_sanitizer import MAX_INPUT, FORMATS

from starlette.datastructures import Headers
from starlette.responses import JSONResponse


READ_TIMEOUT_SECONDS = 30
MAX_CHUNKS = 4096
_JSON_TYPE = re.compile(r"application/(?:json|[a-z0-9!#$&^_.+-]+\+json)", re.I)


def accepts_body(method, path):
    if method not in ("POST", "PUT", "PATCH"):
        return False
    path = path.rstrip("/")
    return not (
        path == "/api/v1/me/deletion-requests"
        or path.endswith("/author-block")
    )


class RequestBoundary:
    def __init__(self, app, max_body):
        self.app = app
        self.max_body = max_body

    async def __call__(self, scope, receive, send):
        if (scope["type"] != "http" or
                not scope.get("path", "").startswith("/api/v1/") or
                scope.get("method") == "OPTIONS"):
            await self.app(scope, receive, send)
            return

        async def reject(status, code, message):
            response = JSONResponse(status_code=status, content={"error": {
                "code": code, "message": message,
                "requestId": scope.get("state", {}).get("request_id"),
            }})
            await response(scope, receive, send)

        headers = Headers(scope=scope)
        photo_upload = (scope["method"] == "POST" and re.fullmatch(r"/api/v1/photos/[0-9a-fA-F-]{36}", scope["path"]) is not None)
        photo_flag = os.getenv("API_PHOTO_SANITIZE_ENABLED", "false")
        rate_flag = os.getenv("API_RATE_LIMIT_ENABLED", "false")
        if photo_upload and (photo_flag not in ("true", "false")
                             or rate_flag not in ("true", "false")):
            # Unknown value (operator typo): fail closed, matching
            # server.validate_flags, instead of treating it as disabled.
            await reject(503, "dependency_unavailable", "Serviço indisponível.")
            return
        if photo_upload and photo_flag == "true" and rate_flag != "true":
            # The endpoint requires both flags; refuse here, before the
            # 4 MiB budget below buffers an unquota'd body that the
            # endpoint would only reject with 503 after the read.
            await reject(503, "dependency_unavailable", "Serviço indisponível.")
            return
        sanitize = (photo_upload and photo_flag == "true"
                    and rate_flag == "true")
        if sanitize:
            # The 4 MiB buffering budget is only for authenticated uploads:
            # require one well-formed Bearer header before reading the body.
            # (Token validity is still verified downstream against Auth.)
            auth = headers.getlist("authorization")
            scheme, _, token = auth[0].partition(" ") if len(auth) == 1 else ("", "", "")
            if (scheme.lower() != "bearer" or not token or len(token) > 8192
                    or not token.isascii()
                    or any(ord(ch) <= 32 or ord(ch) == 127 for ch in token)):
                await reject(401, "unauthorized", "Sessão inválida.")
                return
        budget = MAX_INPUT if sanitize else self.max_body
        lengths = headers.getlist("content-length")
        declared = None
        invalid = (400, "invalid_request", "Solicitação inválida.")
        too_large = (413, "body_too_large", "Dados excedem o limite permitido.")
        unsupported = (415, "unsupported_media_type", "Formato de dados não suportado.")
        no_body = (400, "invalid_request", "A solicitação não aceita dados adicionais.")
        if len(lengths) > 1 or (lengths and "transfer-encoding" in headers):
            await reject(*invalid)
            return
        if lengths:
            value = lengths[0]
            if not value or len(value) > 20 or not value.isascii() or not value.isdecimal():
                await reject(*invalid)
                return
            declared = int(value)
            if declared > budget:
                await reject(*too_large)
                return
        encodings = headers.getlist("content-encoding")
        if len(encodings) > 1 or (encodings and encodings[0].strip().lower() != "identity"):
            await reject(*unsupported)
            return
        permits = accepts_body(scope["method"], scope["path"])
        if not permits and declared:
            await reject(*no_body)
            return
        types = headers.getlist("content-type")
        if len(types) > 1:
            await reject(*invalid)
            return

        # Read only up to the budget, including requests without Content-Length.
        # The platform may already buffer an individual ASGI event; never join
        # an oversized event into a second unbounded allocation.
        data = bytearray()
        chunks = 0
        try:
            # Total read deadline + chunk cap: a slow-drip body must not pin
            # the worker indefinitely (platform timeouts are external).
            async with asyncio.timeout(READ_TIMEOUT_SECONDS):
                while True:
                    event = await receive()
                    chunks += 1
                    if chunks > MAX_CHUNKS:
                        await reject(*invalid)
                        return
                    if event["type"] == "http.disconnect":
                        await reject(*invalid)
                        return
                    chunk = event.get("body", b"")
                    if len(chunk) > budget - len(data):
                        await reject(*too_large)
                        return
                    if chunk and not permits:
                        await reject(*no_body)
                        return
                    data.extend(chunk)
                    if not event.get("more_body", False):
                        break
        except TimeoutError:
            await reject(*invalid)
            return
        if declared is not None and declared != len(data):
            await reject(*invalid)
            return
        media_type = types[0].split(";", 1)[0].strip().lower() if types else ""
        if data and (media_type not in FORMATS if photo_upload else not _JSON_TYPE.fullmatch(media_type)):
            await reject(*unsupported)
            return

        # Replay exactly the bounded body to FastAPI, preserving disconnect
        # behavior after it has been consumed by the downstream Request.
        replayed = False

        async def replay():
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": bytes(data), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)
