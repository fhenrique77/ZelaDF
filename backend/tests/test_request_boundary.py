import asyncio
import uuid

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from server import app, ReportCreate, MAX_JSON_BODY


@pytest.mark.parametrize("method,path", [
    ("GET", "/api/v1/reports"),
    ("DELETE", "/api/v1/reports/" + str(uuid.uuid4())),
    ("POST", "/api/v1/me/deletion-requests"),
    ("POST", "/api/v1/reports/" + str(uuid.uuid4()) + "/author-block"),
])
def test_routes_without_payload_reject_body_before_auth(method, path):
    with TestClient(app) as client:
        response = client.request(method, path, content=b"{}")
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "invalid_request"
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["x-request-id"] == response.json()["error"]["requestId"]


def test_json_media_type_encoding_and_normal_requests():
    with TestClient(app) as client:
        path = "/api/v1/reports"
        for headers in (
            {"Content-Type": "text/plain"},
            {"Content-Type": "application/json", "Content-Encoding": "gzip"},
            {},
        ):
            response = client.post(path, content=b"{}", headers=headers)
            assert response.status_code == 415
            assert response.json()["error"]["code"] == "unsupported_media_type"
        assert client.post(path, json={}).status_code == 401
        assert client.post("/api/v1/me/deletion-requests").status_code == 401
        assert client.get("/health").status_code == 200


def test_duplicate_authorization_is_rejected_without_upstream():
    with TestClient(app) as client:
        response = client.get("/api/v1/me/votes", headers=[
            ("Authorization", "Bearer first"),
            ("Authorization", "Bearer second"),
        ])
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "unauthorized"


@pytest.mark.parametrize("value", [True, False, "-15.79"])
def test_report_coordinates_do_not_coerce_booleans_or_strings(value):
    with pytest.raises(ValidationError):
        ReportCreate(category="buraco", title="Aviso", ra="Plano Piloto",
                     address="Endereço", lat=value, lng=-47.88)


def test_report_detail_rejects_unknown_query_before_database():
    with TestClient(app) as client:
        response = client.get("/api/v1/reports/" + str(uuid.uuid4()) + "?unknown=1")
        assert response.status_code == 400


def test_stream_limit_stops_before_reading_remaining_body():
    from request_boundary import RequestBoundary

    async def run():
        consumed = 0
        messages = []
        async def receive():
            nonlocal consumed
            consumed += 1
            if consumed == 1:
                return {"type": "http.request", "body": b"x" * MAX_JSON_BODY, "more_body": True}
            if consumed == 2:
                return {"type": "http.request", "body": b"x", "more_body": True}
            raise AssertionError("oversized stream must not be read further")
        async def send(message):
            messages.append(message)
        async def downstream(scope, receive, send):
            raise AssertionError("oversized request reached application")
        guard = RequestBoundary(downstream, MAX_JSON_BODY)
        await guard({"type": "http", "method": "POST", "path": "/api/v1/reports",
                     "headers": [(b"content-type", b"application/json")],
                     "state": {"request_id": "synthetic"}}, receive, send)
        assert consumed == 2
        assert messages[0]["status"] == 413
    asyncio.run(run())


def test_guard_replays_accepted_split_body_and_rejects_ambiguous_headers():
    from request_boundary import RequestBoundary

    async def run(headers, expected_status):
        events = iter([
            {"type": "http.request", "body": b"{", "more_body": True},
            {"type": "http.request", "body": b"}", "more_body": False},
        ])
        messages = []
        async def receive():
            return next(events)
        async def send(message):
            messages.append(message)
        async def downstream(scope, receive, send):
            event = await receive()
            assert event["body"] == b"{}" and not event["more_body"]
            await send({"type": "http.response.start", "status": 204, "headers": []})
        guard = RequestBoundary(downstream, MAX_JSON_BODY)
        await guard({"type": "http", "method": "POST", "path": "/api/v1/reports",
                     "headers": headers, "state": {"request_id": "synthetic"}},
                    receive, send)
        assert messages[0]["status"] == expected_status
    base = [(b"content-type", b"application/json")]
    asyncio.run(run(base, 204))
    asyncio.run(run(base + [(b"content-length", b"2"), (b"content-length", b"2")], 400))
    asyncio.run(run(base + [(b"content-length", b"2"), (b"transfer-encoding", b"chunked")], 400))
    asyncio.run(run(base + [(b"content-length", b"3")], 400))
    asyncio.run(run(base + [(b"content-length", str(MAX_JSON_BODY + 1).encode())], 413))


def test_photo_budget_requires_bearer_before_reading_body(monkeypatch):
    monkeypatch.setenv("API_PHOTO_SANITIZE_ENABLED", "true")
    monkeypatch.setenv("API_RATE_LIMIT_ENABLED", "true")
    from request_boundary import RequestBoundary

    async def run(headers):
        consumed = 0
        messages = []
        async def receive():
            nonlocal consumed
            consumed += 1
            return {"type": "http.request", "body": b"x" * 1024, "more_body": False}
        async def send(message):
            messages.append(message)
        async def downstream(scope, receive, send):
            raise AssertionError("unauthenticated photo upload reached application")
        guard = RequestBoundary(downstream, MAX_JSON_BODY)
        await guard({"type": "http", "method": "POST",
                     "path": "/api/v1/photos/" + str(uuid.uuid4()),
                     "headers": headers, "state": {"request_id": "synthetic"}},
                    receive, send)
        return consumed, messages[0]["status"]

    base = [(b"content-type", b"image/jpeg")]
    assert asyncio.run(run(base)) == (0, 401)
    assert asyncio.run(run(base + [(b"authorization", b"Basic abc")])) == (0, 401)
    assert asyncio.run(run(base + [(b"authorization", b"Bearer a"),
                                   (b"authorization", b"Bearer b")])) == (0, 401)


def test_body_read_chunk_cap_and_timeout(monkeypatch):
    import request_boundary
    from request_boundary import RequestBoundary

    async def run(receive):
        messages = []
        async def send(message):
            messages.append(message)
        async def downstream(scope, receive, send):
            raise AssertionError("abusive body reached application")
        guard = RequestBoundary(downstream, MAX_JSON_BODY)
        await guard({"type": "http", "method": "POST", "path": "/api/v1/reports",
                     "headers": [(b"content-type", b"application/json")],
                     "state": {"request_id": "synthetic"}}, receive, send)
        return messages[0]["status"]

    monkeypatch.setattr(request_boundary, "MAX_CHUNKS", 3)
    async def many_chunks():
        return {"type": "http.request", "body": b"x", "more_body": True}
    assert asyncio.run(run(many_chunks)) == 400

    monkeypatch.setattr(request_boundary, "MAX_CHUNKS", 4096)
    monkeypatch.setattr(request_boundary, "READ_TIMEOUT_SECONDS", 0.01)
    async def slow():
        await asyncio.sleep(1)
        return {"type": "http.request", "body": b"{}", "more_body": False}
    assert asyncio.run(run(slow)) == 400


@pytest.mark.parametrize("photo_flag,rate_flag", [
    ("true", "false"),   # sanitize sem rate limit: par mal configurado
    ("true", None),      # rate limit ausente = "false"
    ("true", "on"),      # valor desconhecido: fail-closed (#90)
    ("false", "on"),
    ("on", "true"),
])
def test_photo_upload_flag_pair_fails_closed_before_reading_body(
        monkeypatch, photo_flag, rate_flag):
    monkeypatch.setenv("API_PHOTO_SANITIZE_ENABLED", photo_flag)
    if rate_flag is None:
        monkeypatch.delenv("API_RATE_LIMIT_ENABLED", raising=False)
    else:
        monkeypatch.setenv("API_RATE_LIMIT_ENABLED", rate_flag)
    from request_boundary import RequestBoundary

    async def run():
        consumed = 0
        messages = []
        async def receive():
            nonlocal consumed
            consumed += 1
            return {"type": "http.request",
                    "body": b"x" * (MAX_JSON_BODY + 1), "more_body": False}
        async def send(message):
            messages.append(message)
        async def downstream(scope, receive, send):
            raise AssertionError("misconfigured photo upload reached application")
        guard = RequestBoundary(downstream, MAX_JSON_BODY)
        await guard({"type": "http", "method": "POST",
                     "path": "/api/v1/photos/" + str(uuid.uuid4()),
                     "headers": [(b"content-type", b"image/jpeg"),
                                 (b"authorization", b"Bearer token")],
                     "state": {"request_id": "synthetic"}},
                    receive, send)
        return consumed, messages[0]["status"]

    # Nem o corpo de 4 MiB é bufferizado sem quota: recusa antes da leitura.
    assert asyncio.run(run()) == (0, 503)


def test_photo_budget_above_json_limit_only_with_both_flags(monkeypatch):
    monkeypatch.setenv("API_PHOTO_SANITIZE_ENABLED", "true")
    monkeypatch.setenv("API_RATE_LIMIT_ENABLED", "true")
    from request_boundary import RequestBoundary

    async def run():
        messages = []
        body = b"x" * (MAX_JSON_BODY + 1)
        async def receive():
            return {"type": "http.request", "body": body, "more_body": False}
        async def send(message):
            messages.append(message)
        async def downstream(scope, receive, send):
            event = await receive()
            assert event["body"] == body
            await send({"type": "http.response.start", "status": 204,
                        "headers": []})
        guard = RequestBoundary(downstream, MAX_JSON_BODY)
        await guard({"type": "http", "method": "POST",
                     "path": "/api/v1/photos/" + str(uuid.uuid4()),
                     "headers": [(b"content-type", b"image/jpeg"),
                                 (b"authorization", b"Bearer token")],
                     "state": {"request_id": "synthetic"}},
                    receive, send)
        return messages[0]["status"]

    assert asyncio.run(run()) == 204
