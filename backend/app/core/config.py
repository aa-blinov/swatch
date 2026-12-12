import os
from functools import lru_cache
from pathlib import Path


class Settings:
    def __init__(self) -> None:
        self.database_url: str = os.getenv("DATABASE_URL", "sqlite:///./swatch.db")
        self.media_dir: Path = Path(os.getenv("MEDIA_DIR", "./media"))
        self.cookie_secure: bool = os.getenv("COOKIE_SECURE", "false").lower() == "true"
        self.session_ttl_days: int = int(os.getenv("SESSION_TTL_DAYS", "30"))
        self.max_upload_bytes: int = int(os.getenv("MAX_UPLOAD_BYTES", str(20 * 1024 * 1024)))
        self.max_image_pixels: int = int(os.getenv("MAX_IMAGE_PIXELS", "40000000"))
        self.cors_origins: list[str] = [o for o in os.getenv("CORS_ORIGINS", "").split(",") if o]
        # SMTP (необязательно): нужна будет для регистрации/восстановления пароля публичной версии
        self.smtp_enabled: bool = os.getenv("SMTP_ENABLED", "false").lower() in ("1", "true", "yes")
        self.smtp_host: str = os.getenv("SMTP_HOST", "")
        self.smtp_port: int = int(os.getenv("SMTP_PORT", "465"))
        self.smtp_user: str = os.getenv("SMTP_USER", "")
        self.smtp_password: str = os.getenv("SMTP_PASSWORD", "")
        self.smtp_from: str = os.getenv("SMTP_FROM", "") or self.smtp_user


@lru_cache
def get_settings() -> Settings:
    return Settings()
