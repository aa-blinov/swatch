"""Файлы: проверка MIME, защита от decompression bomb, WebP без EXIF/GPS."""
import io
import uuid
from pathlib import Path

from PIL import Image, ImageOps

from app.core.config import get_settings
from app.core.errors import err
from app.database.models import MediaAsset

ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_FULL_EDGE = 1920
FULL_QUALITY = 82
THUMB_EDGE = 480
THUMB_QUALITY = 74


def _media_root(user_id: uuid.UUID) -> Path:
    root = get_settings().media_dir / str(user_id)
    root.mkdir(parents=True, exist_ok=True)
    return root


def process_upload(user_id: uuid.UUID, data: bytes, original_name: str,
                   owner_type: str | None = None, owner_id=None) -> MediaAsset:
    settings = get_settings()
    if len(data) > settings.max_upload_bytes:
        raise err("file_too_large", "Файл превышает допустимый размер")
    if data[:5] == b"%PDF-":
        name = f"{uuid.uuid4()}.pdf"
        ( _media_root(user_id) / name).write_bytes(data)
        return MediaAsset(user_id=user_id, filename=name, original_name=original_name,
                          mime="application/pdf", kind="pdf", size_bytes=len(data),
                          owner_type=owner_type, owner_id=owner_id)
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except Exception:
        raise err("invalid_file", "Неподдерживаемый или повреждённый файл изображения")
    if image.format not in ALLOWED_IMAGE_FORMATS:
        raise err("invalid_file", f"Формат {image.format} не поддерживается")
    if image.width * image.height > settings.max_image_pixels:
        raise err("invalid_file", "Изображение слишком большое")
    image = ImageOps.exif_transpose(image)
    if image.mode not in ("RGB", "RGBA"):
        image = image.convert("RGB")
    image.thumbnail((MAX_FULL_EDGE, MAX_FULL_EDGE), Image.Resampling.LANCZOS)
    width, height = image.size
    stem = str(uuid.uuid4())
    stored = f"{stem}.webp"
    buf = io.BytesIO()
    image.save(buf, format="WEBP", quality=FULL_QUALITY, method=4)  # EXIF/GPS не сохраняются
    payload = buf.getvalue()
    (_media_root(user_id) / stored).write_bytes(payload)
    thumb_name = f"{stem}_thumb.webp"
    thumb = image.copy()
    thumb.thumbnail((THUMB_EDGE, THUMB_EDGE), Image.Resampling.LANCZOS)
    tbuf = io.BytesIO()
    thumb.save(tbuf, format="WEBP", quality=THUMB_QUALITY, method=4)
    (_media_root(user_id) / thumb_name).write_bytes(tbuf.getvalue())
    return MediaAsset(user_id=user_id, filename=stored, thumb_filename=thumb_name,
                      original_name=original_name, mime="image/webp", kind="image",
                      width=width, height=height, size_bytes=len(payload),
                      owner_type=owner_type, owner_id=owner_id)


def media_path(user_id: uuid.UUID, asset: MediaAsset, variant: str = "full") -> Path:
    root = get_settings().media_dir / str(user_id)
    if variant == "thumb" and asset.thumb_filename:
        thumb = root / asset.thumb_filename
        if thumb.exists():
            return thumb
    return root / asset.filename
