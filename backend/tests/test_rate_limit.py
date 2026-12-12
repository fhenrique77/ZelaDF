import uuid
import httpx
from fastapi.testclient import TestClient
from server import app
import rate_limit
from test_votes import token_for


def test_ip_limit_precedes_auth_and_uses_provider_header(monkeypatch):
    monkeypatch.setenv("API_RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("VERCEL", "1")
    calls = []
    async def limiter(scope, subject):
        calls.append((scope, subject))
        return 17
    monkeypatch.setattr(rate_limit, "consume", limiter)
    with TestClient(app) as client:
        response = client.get("/api/v1/me/votes", headers={
            "x-vercel-forwarded-for": "192.0.2.10", "x-forwarded-for": "198.51.100.7",
            "Authorization": "Bearer invalid"
        })
        assert response.status_code == 429
        assert response.headers["retry-after"] == "17"
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["error"]["code"] == "rate_limited"
        assert calls == [("ip", "192.0.2.10")]
        assert client.get("/health").status_code == 200


def test_verified_account_has_independent_write_limit(monkeypatch):
    monkeypatch.setenv("API_RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setenv("SUPABASE_PUBLIC_KEY", "public-test-key")
    actor = str(uuid.uuid4())
    calls = []
    async def limiter(scope, subject):
        calls.append((scope, subject))
        return 9 if scope == "account_write" else 0
    monkeypatch.setattr(rate_limit, "consume", limiter)
    monkeypatch.setattr(rate_limit, "client_subject", lambda request: "192.0.2.2")
    def upstream(req):
        assert req.url.path == "/auth/v1/user"
        return httpx.Response(200, json={"id": actor})
    with TestClient(app) as client:
        original = app.state.http
        app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(upstream))
        try:
            response = client.put(f"/api/v1/reports/{uuid.uuid4()}/vote",
                headers={"Authorization": f"Bearer {token_for(actor)}"}, json={"confirmed": True})
            assert response.status_code == 429
            assert response.headers["retry-after"] == "9"
            assert calls == [("ip", "192.0.2.2"), ("account_write", actor)]
        finally:
            app.state.http = original


def test_missing_trusted_ip_and_store_failure_fail_closed(monkeypatch):
    monkeypatch.setenv("API_RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("VERCEL", "1")
    async def unavailable(scope, subject):
        raise rate_limit.LimitUnavailable()
    monkeypatch.setattr(rate_limit, "consume", unavailable)
    with TestClient(app) as client:
        assert client.get("/api/v1/reports", headers={"x-forwarded-for": "192.0.2.1"}).status_code == 503
        response = client.get("/api/v1/reports", headers={"x-vercel-forwarded-for": "192.0.2.1"})
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "dependency_unavailable"
