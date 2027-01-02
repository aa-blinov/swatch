import hashlib
from datetime import UTC, datetime, timedelta

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.core.errors import err
from app.core.security import verify_password
from app.core.staff import check_access
from app.database.models import McpToken, User, UserSession
from app.database.session import get_db, lock_workshop
from app.services.inventory import aware

_LAST_USED_THROTTLE = timedelta(minutes=5)
# Здесь долго ждут чужой сервер или разбирают файлы: держать из-за этого остальные записи мастерской нельзя
_UNLOCKED = ("/api/v1/auth/", "/api/v1/media", "/api/v1/backup", "/api/v1/pinterest")


def _serialize_writes(request: Request, db: Session, user_id) -> None:
    if request.method not in ("GET", "HEAD", "OPTIONS") and not request.url.path.startswith(_UNLOCKED):
        lock_workshop(db, user_id)


def extract_bearer_token(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if not auth:
        return None
    parts = auth.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None
    tok = parts[1].strip()
    return tok or None


def authenticate_bearer_token(db: Session, raw_token: str) -> tuple[McpToken, User] | None:
    if not raw_token:
        return None
    tok_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    row = db.execute(
        select(McpToken, User)
        .join(User, User.id == McpToken.user_id)
        .options(joinedload(User.settings))
        .where(McpToken.token_hash == tok_hash)
    ).first()
    if not row:
        return None
    tok, user = row
    if tok.revoked_at is not None or user.owner_id:  # помощнику токен владельца не положен
        return None
    now = datetime.now(UTC)
    if tok.expires_at is not None and aware(tok.expires_at) <= now:
        return None
    if tok.last_used_at is None or (now - aware(tok.last_used_at)) >= _LAST_USED_THROTTLE:
        tok.last_used_at = now
        db.commit()
    return tok, user


def find_login(db: Session, ident: str, password: str) -> User | None:
    """Вход по логину или почте. Пароль сверяем с обоими: чужой логин, равный моей почте, не закроет мне вход."""
    rows = db.execute(select(User).where((User.username == ident) | (User.email == ident.lower()))).scalars().all()
    return next((u for u in rows if verify_password(u.password_hash, password)), None)


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        raw_token = extract_bearer_token(request)
        authed = authenticate_bearer_token(db, raw_token or "")
        if not authed:
            raise err("unauthorized", "Недействительный или отозванный токен", 401)
        tok, user = authed
        request.state.auth_kind = "bearer"
        request.state.mcp_token = tok
        _serialize_writes(request, db, user.id)
        return user

    token = request.cookies.get("swatch_session")
    if not token:
        raise err("unauthorized", "Требуется вход", 401)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    row = db.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .options(joinedload(User.settings))
        .where(UserSession.token_hash == token_hash)
    ).first()
    if not row:
        raise err("unauthorized", "Сессия недействительна", 401)
    session, user = row
    if aware(session.expires_at) < datetime.now(UTC):
        raise err("unauthorized", "Сессия истекла", 401)
    request.state.auth_kind = "cookie"
    request.state.session = session
    _serialize_writes(request, db, user.owner_id or user.id)
    if user.owner_id:
        check_access(request)
        request.state.staff = db.info["staff"] = user
        # Дальше всё работает с данными мастерской, ограничивает список доступа и чистка ответа
        return db.execute(select(User).options(joinedload(User.settings)).where(User.id == user.owner_id)).scalar_one()
    return user


def require_cookie_session(request: Request) -> None:
    if request.headers.get("authorization", "").lower().startswith("bearer ") or getattr(
        request.state, "auth_kind", None
    ) == "bearer":
        raise err(
            "forbidden_for_token",
            "Эта операция доступна только из веб-интерфейса",
            403,
        )


def verify_csrf(request: Request) -> None:
    """Для изменяющих cookie-запросов: заголовок должен совпадать с cookie."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    if extract_bearer_token(request):
        # Bearer-запросы не используют cookie и не подвержены CSRF;
        # get_current_user при наличии Bearer строго игнорирует cookie.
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
