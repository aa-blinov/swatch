"""Отправка писем через SMTP (SSL). Конфигурация — только из env, без секретов в коде."""
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import Settings
from app.core.errors import err


def send_email(to: str, subject: str, body: str) -> bool:
    settings = Settings()
    if not settings.smtp_enabled or not settings.smtp_host:
        raise err("smtp_disabled", "Почтовый сервер не настроен (SMTP_ENABLED=false)", 503)
    msg = EmailMessage()
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    try:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port,
                              timeout=15, context=ssl.create_default_context()) as server:
            server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(msg)
    except Exception as exc:
        raise err("smtp_send_failed", f"Не удалось отправить письмо: {exc}", 502) from exc
    return True
