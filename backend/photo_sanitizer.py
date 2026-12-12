"""Decode untrusted raster images and encode only fresh pixels as JPEG."""
import asyncio
import io
import os
import threading
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_INPUT = 4 * 1024 * 1024
MAX_PIXELS = 25_000_000
MAX_EDGE = 2048
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
# Bound simultaneous decodes inside each warm process; distributed limit is separate.
_decode_slot = threading.BoundedSemaphore(1)


class InvalidPhoto(Exception):
    pass


class PhotoStoreUnavailable(Exception):
    pass


def sanitize(data: bytes, media_type: str) -> bytes:
    if not data or len(data) > MAX_INPUT or media_type not in FORMATS:
        raise InvalidPhoto()
    if not _decode_slot.acquire(blocking=False):
        raise PhotoStoreUnavailable()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data), formats=list(FORMATS.values())) as source:
                if (source.format != FORMATS[media_type] or getattr(source, "n_frames", 1) != 1
                        or source.width * source.height > MAX_PIXELS):
                    raise InvalidPhoto()
                source.load()
                oriented = ImageOps.exif_transpose(source)
                oriented.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
                rgba = oriented.convert("RGBA")
                # Fresh canvas: source info, EXIF, ICC, XMP, comments and trailing bytes never copied.
                clean = Image.new("RGB", rgba.size, "white")
                clean.paste(rgba, mask=rgba.getchannel("A"))
                output = io.BytesIO()
                clean.save(output, format="JPEG", quality=88, optimize=True)
                result = output.getvalue()
                if not result or len(result) > MAX_INPUT:
                    raise InvalidPhoto()
                return result
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError,
            Image.DecompressionBombWarning, Image.DecompressionBombError) as exc:
        raise InvalidPhoto() from exc
    finally:
        _decode_slot.release()


async def _query(statement, args):
    dsn = os.getenv("API_PHOTO_ATTEST_DSN", "")
    if not dsn:
        raise PhotoStoreUnavailable()
    try:
        import psycopg
        async with asyncio.timeout(5):
            conn = await psycopg.AsyncConnection.connect(
                dsn, connect_timeout=3, sslmode="verify-full", prepare_threshold=None
            )
            async with conn:
                async with conn.cursor() as cursor:
                    await cursor.execute("SET LOCAL statement_timeout = '2s'")
                    await cursor.execute(statement, args)
                    row = await cursor.fetchone()
                    if not row or type(row[0]) is not bool:
                        raise PhotoStoreUnavailable()
                    return row[0]
    except Exception as exc:
        raise PhotoStoreUnavailable() from exc


async def has_attestation(path, actor, digest=None):
    return await _query("SELECT zeladf_photo_security.has_attestation(%s,%s,%s)", (path,actor,digest))


async def attest(path, actor, object_id, digest):
    return await _query("SELECT zeladf_photo_security.attest(%s,%s::uuid,%s::uuid,%s)", (path,actor,object_id,digest))
