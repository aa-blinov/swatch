import hashlib
from datetime import UTC, datetime

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import err
from app.database.models import User, UserSession
from app.database.session import get_db
from app.services.inventory import aware


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get("swatch_session")
    if not token:
        raise err("unauthorized", "Требуется вход", 401)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    session = db.execute(select(UserSession).where(
        UserSession.token_hash == token_hash)).scalar_one_or_none()
    if not session:
        raise err("unauthorized", "Сессия недействительна", 401)
    if aware(session.expires_at) < datetime.now(UTC):
        raise err("unauthorized", "Сессия истекла", 401)
    user = db.get(User, session.user_id)
    if not user:
        raise err("unauthorized", "Пользователь не найден", 401)
    request.state.session = session
    return user


def verify_csrf(request: Request) -> None:
    """Для изменяющих cookie-запросов: заголовок должен совпадать с cookie."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    if request.url.path.startswith("/api/v1/admin/migrate-from-d1/"):
        return
    if request.url.path in (
        "/api/v1/auth/bootstrap",
        "/api/v1/auth/login",
        "/api/v1/auth/register",
        "/api/v1/auth/password-reset/request",
        "/api/v1/auth/password-reset/confirm",
    ):
        return  # сессии ещё нет — CSRF неприменим
    cookie_token = request.cookies.get("swatch_csrf")
    header_token = request.headers.get("x-csrf-token")
    if not cookie_token or not header_token or cookie_token != header_token:
        raise err("csrf_failed", "Недействительный CSRF-токен", 403)
