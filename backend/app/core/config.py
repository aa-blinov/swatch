import os
from functools import lru_cache
from pathlib import Path


class Settings:
    def __init__(self) -> None:
        self.database_url: str = os.getenv("DATABASE_URL", "sqlite:///./swatch.db")
        self.media_dir: Path = Path(os.getenv("MEDIA_DIR", "./media"))
        self.media_accel_prefix: str = os.getenv("MEDIA_ACCEL_PREFIX", "").rstrip("/")
        self.cookie_secure: bool = os.getenv("COOKIE_SECURE", "false").lower() == "true"
        self.session_ttl_days: int = int(os.getenv("SESSION_TTL_DAYS", "30"))
        self.max_upload_bytes: int = int(os.getenv("MAX_UPLOAD_BYTES", str(20 * 1024 * 1024)))
        # Место под фото и PDF на одну мастерскую
        self.media_quota_bytes: int = int(os.getenv("MEDIA_QUOTA_BYTES") or 1024 ** 3)
        self.max_image_pixels: int = int(os.getenv("MAX_IMAGE_PIXELS", "40000000"))
        self.cors_origins: list[str] = [o for o in os.getenv("CORS_ORIGINS", "").split(",") if o]
        self.allow_registration: bool = os.getenv("ALLOW_REGISTRATION", "true").lower() in ("1", "true", "yes")
        self.app_base_url: str = os.getenv("APP_BASE_URL", "").rstrip("/")
        _auto_backup = os.getenv("AUTO_BACKUP_DIR", "").strip()
        self.auto_backup_dir: Path | None = Path(_auto_backup) if _auto_backup else None
        self.offsite_backup_enabled: bool = os.getenv("OFFSITE_BACKUP_ENABLED", "false").lower() in ("1", "true", "yes")
        self.offsite_backup_bucket: str = os.getenv("OFFSITE_BACKUP_BUCKET", "").strip()
        # SMTP (необязательно): нужна для восстановления пароля / тестовой почты
        self.smtp_enabled: bool = os.getenv("SMTP_ENABLED", "false").lower() in ("1", "true", "yes")
        self.smtp_host: str = os.getenv("SMTP_HOST", "")
        self.smtp_port: int = int(os.getenv("SMTP_PORT", "465"))
        self.smtp_user: str = os.getenv("SMTP_USER", "")
        self.smtp_password: str = os.getenv("SMTP_PASSWORD", "")
        self.smtp_from: str = os.getenv("SMTP_FROM", "") or self.smtp_user
        # Pinterest API v5 OAuth (необязательно): для подключения аккаунта и синхронизации досок
        self.pinterest_client_id: str = os.getenv("PINTEREST_CLIENT_ID", "").strip()
        self.pinterest_client_secret: str = os.getenv("PINTEREST_CLIENT_SECRET", "").strip()
        self.pinterest_redirect_uri: str = os.getenv("PINTEREST_REDIRECT_URI", "").strip()
        self.pinterest_api_base: str = os.getenv("PINTEREST_API_BASE", "https://api.pinterest.com/v5").rstrip("/")


@lru_cache
def get_settings() -> Settings:
    return Settings()
