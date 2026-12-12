"""Shared API rate limiting; no persistent state or credentials in the client."""
import asyncio
import hashlib
import hmac
import ipaddress
import os


class LimitUnavailable(Exception):
    pass


def client_subject(request):
    if os.getenv("VERCEL") == "1":
        values = request.headers.getlist("x-vercel-forwarded-for")
        raw = values[0] if len(values) == 1 else ""
    else:
        raw = request.client.host if request.client else ""
    try:
        ip = ipaddress.ip_address(raw.strip())
        if getattr(ip, "ipv4_mapped", None):
            ip = ip.ipv4_mapped
        if ip.version == 6:
            return str(ipaddress.ip_network(f"{ip}/64", strict=False))
        return str(ip)
    except ValueError as exc:
        raise LimitUnavailable() from exc


async def consume(scope, subject):
    secret = os.getenv("API_RATE_LIMIT_SECRET", "")
    dsn = os.getenv("API_RATE_LIMIT_DSN", "")
    if len(secret) < 32 or not dsn:
        raise LimitUnavailable()
    digest = hmac.new(secret.encode(), f"{scope}:{subject}".encode(), hashlib.sha256).hexdigest()
    try:
        import psycopg
        async with asyncio.timeout(5):
            conn = await psycopg.AsyncConnection.connect(
                dsn, connect_timeout=3, sslmode="verify-full", prepare_threshold=None
            )
            async with conn:
                async with conn.cursor() as cursor:
                    await cursor.execute("SET LOCAL statement_timeout = '2s'")
                    await cursor.execute("SET LOCAL lock_timeout = '1s'")
                    await cursor.execute("SELECT zeladf_rate_limit.consume(%s,%s)", (scope,digest))
                    row = await cursor.fetchone()
                    if not row or type(row[0]) is not int or not 0 <= row[0] <= 60:
                        raise LimitUnavailable()
                    return row[0]
    except Exception as exc:
        raise LimitUnavailable() from exc
