import io
import uuid
import httpx
import pytest
from PIL import Image
from fastapi.testclient import TestClient

from server import app
import photo_sanitizer
from test_votes import token_for


def source_image():
    buffer = io.BytesIO()
    exif = Image.Exif()
    exif[270] = "private-description"
    exif[34853] = {1: "N", 2: (1.0, 2.0, 3.0), 3: "W", 4: (4.0, 5.0, 6.0)}
    Image.new("RGB", (64, 32), "red").save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue() + b"private-trailing-data"


def test_sanitize_reencodes_only_pixels():
    raw = source_image()
    assert b"private-description" in raw
    assert Image.open(io.BytesIO(raw)).getexif().get_ifd(34853)
    result = photo_sanitizer.sanitize(raw, "image/jpeg")
    with Image.open(io.BytesIO(result)) as image:
        assert image.format == "JPEG"
        assert image.size == (64, 32)
        assert not image.getexif()
        assert "exif" not in image.info and "icc_profile" not in image.info
    assert b"private-description" not in result
    assert b"private-trailing-data" not in result


@pytest.mark.parametrize("raw,media", [(b"not-image", "image/jpeg"), (b"", "image/png")])
def test_rejects_invalid_bytes(raw, media):
    with pytest.raises(photo_sanitizer.InvalidPhoto):
        photo_sanitizer.sanitize(raw, media)


def test_rejects_mime_mismatch_and_pixel_limit(monkeypatch):
    raw = source_image()
    with pytest.raises(photo_sanitizer.InvalidPhoto):
        photo_sanitizer.sanitize(raw, "image/png")
    monkeypatch.setattr(photo_sanitizer, "MAX_PIXELS", 100)
    with pytest.raises(photo_sanitizer.InvalidPhoto):
        photo_sanitizer.sanitize(raw, "image/jpeg")


def test_authenticated_upload_attests_only_fresh_storage_receipt(monkeypatch):
    monkeypatch.setenv("API_PHOTO_SANITIZE_ENABLED", "true")
    monkeypatch.setenv("API_RATE_LIMIT_ENABLED", "true")
    import server
    async def no_limit(scope, subject):
        return 0
    monkeypatch.setattr(server.rate_limit, "consume", no_limit)
    monkeypatch.setattr(server.rate_limit, "client_subject", lambda request: "192.0.2.1")
    monkeypatch.setenv("SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setenv("SUPABASE_PUBLIC_KEY", "public-test-key")
    actor, file_id, object_id = [str(uuid.uuid4()) for _ in range(3)]
    path = f"{actor}/{file_id}.jpg"
    state = {"attested": False, "duplicate": False, "uploads": 0}
    async def has_attestation(p, owner, digest=None):
        assert (p, owner) == (path, actor)
        return state["attested"]
    async def attest(p, owner, obj, digest):
        assert (p, owner, obj) == (path, actor, object_id)
        state["attested"] = True
        return True
    monkeypatch.setattr(photo_sanitizer, "has_attestation", has_attestation)
    monkeypatch.setattr(photo_sanitizer, "attest", attest)
    def upstream(request):
        if request.url.path == "/auth/v1/user":
            return httpx.Response(200, json={"id": actor})
        assert request.url.path == "/storage/v1/object/report-photos/" + path
        assert request.headers["x-upsert"] == "false"
        assert b"private-description" not in request.content
        state["uploads"] += 1
        if state["duplicate"]:
            return httpx.Response(409)
        return httpx.Response(200, json={"Id": object_id, "Key": "report-photos/" + path})
    with TestClient(app) as client:
        original = app.state.http
        app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(upstream))
        try:
            route = "/api/v1/photos/" + file_id
            headers = {"Authorization": f"Bearer {token_for(actor)}", "Content-Type": "image/jpeg"}
            assert client.post(route, content=source_image(), headers={"Content-Type": "image/jpeg"}).status_code == 401
            state["duplicate"] = True
            assert client.post(route, content=source_image(), headers=headers).status_code == 409
            assert not state["attested"]
            state["duplicate"] = False
            assert client.post(route, content=source_image(), headers=headers).json() == {"photoPath": path}
            assert client.post(route, content=source_image(), headers=headers).json() == {"photoPath": path}
            assert state["uploads"] == 2
        finally:
            app.state.http = original
