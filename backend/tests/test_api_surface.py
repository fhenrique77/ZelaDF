import os
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from server import app, valid_cors_origins


def test_interactive_docs_and_openapi_schema_are_not_served():
    with TestClient(app) as client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert client.get(path).status_code == 404


def test_api_responses_carry_security_headers():
    with TestClient(app) as client:
        for path in ("/health", "/api/v1/me/reports"):
            response = client.get(path)
            assert response.headers["x-content-type-options"] == "nosniff"
            assert response.headers["x-frame-options"] == "DENY"
            assert response.headers["referrer-policy"] == "no-referrer"
            assert "frame-ancestors 'none'" in response.headers["content-security-policy"]


def test_cors_origins_must_be_exact_https_origins():
    assert valid_cors_origins("https://zela-df.vercel.app, https://localhost") == [
        "https://zela-df.vercel.app", "https://localhost",
    ]
    assert valid_cors_origins("http://localhost:8443") == ["http://localhost:8443"]
    for raw in ("*", "http://zela-df.vercel.app", "https://zela-df.vercel.app/path",
                "https://user@zela-df.vercel.app", "https://zela-df.vercel.app?x=1",
                "zela-df.vercel.app", "https://zela-df.vercel.app,*"):
        assert valid_cors_origins(raw) == []


def test_cors_exposes_retry_after_and_request_id():
    script = """
from fastapi.testclient import TestClient
from server import app
with TestClient(app) as client:
    response = client.get('/api/v1/me/reports', headers={'Origin': 'https://localhost'})
    assert response.status_code == 401
    exposed = response.headers.get('access-control-expose-headers', '').lower()
    assert 'retry-after' in exposed and 'x-request-id' in exposed
"""
    env = os.environ.copy()
    env["API_CORS_ORIGINS"] = "https://localhost"
    result = subprocess.run(
        [sys.executable, "-c", script],
        cwd=Path(__file__).resolve().parents[1], env=env,
        capture_output=True, text=True, timeout=30,
    )
    assert result.returncode == 0, result.stderr


def test_ready_result_is_cached_briefly(monkeypatch):
    import server

    calls = 0

    class FakeResponse:
        def raise_for_status(self):
            return None

    class FakeHttp:
        async def get(self, *args, **kwargs):
            nonlocal calls
            calls += 1
            return FakeResponse()

    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_PUBLIC_KEY", "public-test-key")
    server._ready_cache.update(checked_at=0.0, ok=False)
    with TestClient(app) as client:
        app.state.http = FakeHttp()
        assert client.get("/ready").status_code == 200
        assert client.get("/ready").status_code == 200
    assert calls == 1
