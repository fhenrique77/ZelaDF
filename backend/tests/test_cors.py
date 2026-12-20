import os
import subprocess
import sys
from pathlib import Path


def test_application_errors_include_cors_for_allowed_origin():
    script = """
from fastapi.testclient import TestClient
from server import app
with TestClient(app) as client:
    allowed = client.get('/api/v1/me/reports', headers={'Origin': 'https://localhost'})
    assert allowed.status_code == 401
    assert allowed.headers.get('access-control-allow-origin') == 'https://localhost'
    denied = client.get('/api/v1/me/reports', headers={'Origin': 'https://example.invalid'})
    assert denied.status_code == 401
    assert 'access-control-allow-origin' not in denied.headers
"""
    env = os.environ.copy()
    env['API_CORS_ORIGINS'] = 'https://localhost'
    result = subprocess.run([sys.executable, '-c', script],
                            cwd=Path(__file__).resolve().parents[1], env=env,
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr


def test_preflight_responses_carry_security_headers():
    # CORSMiddleware answers preflight before request_context runs; the
    # security headers must still be present, allowed or denied.
    script = """
from fastapi.testclient import TestClient
from server import app

def assert_security_headers(response):
    assert response.headers['x-content-type-options'] == 'nosniff'
    assert response.headers['x-frame-options'] == 'DENY'
    assert response.headers['referrer-policy'] == 'no-referrer'
    assert response.headers['permissions-policy'] == 'geolocation=(), camera=(), microphone=()'
    assert "frame-ancestors 'none'" in response.headers['content-security-policy']
    assert response.headers['cache-control'] == 'no-store'
    assert response.headers['x-request-id']

with TestClient(app) as client:
    allowed = client.options('/api/v1/reports', headers={
        'Origin': 'https://localhost',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
    })
    assert allowed.status_code == 200
    assert allowed.headers.get('access-control-allow-origin') == 'https://localhost'
    assert_security_headers(allowed)
    denied = client.options('/api/v1/reports', headers={
        'Origin': 'https://example.invalid',
        'Access-Control-Request-Method': 'POST',
    })
    assert denied.status_code == 400
    assert 'access-control-allow-origin' not in denied.headers
    assert_security_headers(denied)
"""
    env = os.environ.copy()
    env['API_CORS_ORIGINS'] = 'https://localhost'
    result = subprocess.run([sys.executable, '-c', script],
                            cwd=Path(__file__).resolve().parents[1], env=env,
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
