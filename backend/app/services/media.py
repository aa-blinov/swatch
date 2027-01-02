"""Файлы: проверка MIME, защита от decompression bomb, WebP без EXIF/GPS."""
import io
import os
import uuid
from pathlib import Path

from PIL import Image, ImageOps

from app.core.config import get_settings
from app.core.errors import err
from app.database.models import MediaAsset

ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_FULL_EDGE = 1920
FULL_QUALITY = 82
# Карточка на айфоне занимает около 520 физических пикселей в ширину, 480 там уже мылит ткань
THUMB_EDGE = 720
THUMB_QUALITY = 74


def _media_root(user_id: uuid.UUID) -> Path:
    root = get_settings().media_dir / str(user_id)
    root.mkdir(parents=True, exist_ok=True)
    return root


def thumb_name_for(filename: str) -> str:
    return f"{Path(filename).stem}_thumb{THUMB_EDGE}.webp"


def _write_thumb(image: Image.Image, path: Path) -> None:
    thumb = image.copy()
    thumb.thumbnail((THUMB_EDGE, THUMB_EDGE), Image.Resampling.LANCZOS)
    # Через временный файл: соседний запрос не должен прочитать половину картинки
    tmp = path.with_name(f"{path.name}.{uuid.uuid4().hex}.tmp")
    thumb.save(tmp, format="WEBP", quality=THUMB_QUALITY, method=4)
    os.replace(tmp, path)


def media_used(user_id: uuid.UUID) -> int:
    """Считаем по диску, а не по size_bytes: так видны миниатюры, и размер не подделать импортом архива."""
    try:
        with os.scandir(get_settings().media_dir / str(user_id)) as files:
            return sum(f.stat().st_size for f in files)
    except FileNotFoundError:
        return 0


def media_full(user_id: uuid.UUID, extra: int = 0) -> bool:
    return media_used(user_id) + extra > get_settings().media_quota_bytes


def check_quota(user_id: uuid.UUID, extra: int = 0) -> None:
    if media_full(user_id, extra):
        raise err("media_quota", "Место для фото и файлов закончилось. Удалите лишнее и очистите корзину", 413)


def process_upload(user_id: uuid.UUID, data: bytes, original_name: str,
                   owner_type: str | None = None, owner_id=None) -> MediaAsset:
    settings = get_settings()
    if len(data) > settings.max_upload_bytes:
        raise err("file_too_large", "Файл превышает допустимый размер")
    check_quota(user_id)
    if data[:5] == b"%PDF-":
        name = f"{uuid.uuid4()}.pdf"
        ( _media_root(user_id) / name).write_bytes(data)
        return MediaAsset(user_id=user_id, filename=name, original_name=original_name,
                          mime="application/pdf", kind="pdf", size_bytes=len(data),
                          owner_type=owner_type, owner_id=owner_id)
    try:
        image = Image.open(io.BytesIO(data))
        # До распаковки: полмегабайта на диске могут развернуться в полгигабайта в памяти
        huge = image.width * image.height > settings.max_image_pixels
        if not huge:
            image.load()
    except Exception:
        raise err("invalid_file", "Неподдерживаемый или повреждённый файл изображения")
    if image.format not in ALLOWED_IMAGE_FORMATS:
        raise err("invalid_file", f"Формат {image.format} не поддерживается")
    if huge:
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
    thumb_name = thumb_name_for(stored)
    _write_thumb(image, _media_root(user_id) / thumb_name)
    return MediaAsset(user_id=user_id, filename=stored, thumb_filename=thumb_name,
                      original_name=original_name, mime="image/webp", kind="image",
                      width=width, height=height, size_bytes=len(payload),
                      owner_type=owner_type, owner_id=owner_id)


def media_path(user_id: uuid.UUID, asset: MediaAsset, variant: str = "full") -> Path:
    root = get_settings().media_dir / str(user_id)
    if variant == "thumb" and asset.kind == "image":
        thumb = root / thumb_name_for(asset.filename)
        if thumb.exists():
            return thumb
        # Фото загружено до нынешнего размера миниатюр: делаем её один раз из большого файла
        try:
            with Image.open(root / asset.filename) as image:
                image = ImageOps.exif_transpose(image)
                _write_thumb(image if image.mode in ("RGB", "RGBA") else image.convert("RGB"), thumb)
            return thumb
        except OSError:
            if asset.thumb_filename and (root / asset.thumb_filename).exists():
                return root / asset.thumb_filename
    return root / asset.filename
