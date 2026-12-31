"""Защита от дублей: повторный POST с тем же Idempotency-Key получает сохранённый ответ, а не вторую запись.

Нужна для случая, когда сервер всё сохранил, но связь оборвалась до ответа и клиент повторяет запрос.
"""
import hashlib
from datetime import UTC, datetime, timedelta

import anyio
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.database.models import IdempotentRequest, UserSession
from app.database.session import SessionLocal

KEEP = timedelta(days=30)  # офлайн-очередь на телефоне может дождаться сети не сразу
# ponytail: если процесс убили между записью и сохранением ответа, через этот срок повтор выполнится заново.
# Убрать щель можно, только отмечая ключ в той же транзакции, что и саму запись.
ABANDONED = timedelta(minutes=5)
WAIT_SECONDS = 10


def _claim(token: str, key: str):
    """None: сессии нет. Иначе (id заявки или None, сохранённая запись или None)."""
    now = datetime.now(UTC)
    with SessionLocal() as db:
        user_id = db.execute(select(UserSession.user_id).where(
            UserSession.token_hash == hashlib.sha256(token.encode()).hexdigest(),
            UserSession.expires_at > now)).scalar_one_or_none()
        if user_id is None:
            return None
        same = (IdempotentRequest.user_id == user_id, IdempotentRequest.key == key)
        db.execute(delete(IdempotentRequest).where(IdempotentRequest.created_at < now - KEEP))
        db.execute(delete(IdempotentRequest).where(
            *same, IdempotentRequest.status.is_(None), IdempotentRequest.created_at < now - ABANDONED))
        row = db.execute(select(IdempotentRequest).where(*same)).scalar_one_or_none()
        if row is None:
            row = IdempotentRequest(user_id=user_id, key=key)
            db.add(row)
            try:
                db.commit()
                return row.id, None
            except IntegrityError:  # параллельный запрос успел раньше
                db.rollback()
                return None, None
        db.commit()
        return None, row if row.status is not None else None


def _finish(claim_id, status: int | None, body: str = "") -> None:
    with SessionLocal() as db:
        row = db.get(IdempotentRequest, claim_id)
        if row is None:
            return
        if status is None:
            db.delete(row)
        else:
            row.status, row.body = status, body
        db.commit()


class IdempotencyMiddleware:
    # Чистый ASGI, а не BaseHTTPMiddleware: ответ надо сохранить, даже если клиент уже отключился
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] != "POST" or scope["path"].startswith("/api/v1/auth/"):
            return await self.app(scope, receive, send)
        request = Request(scope)
        key = request.headers.get("idempotency-key", "")
        token = request.cookies.get("swatch_session")
        if not token or not 0 < len(key) <= 80:
            return await self.app(scope, receive, send)

        for attempt in range(WAIT_SECONDS * 2 + 1):
            claim = await run_in_threadpool(_claim, token, key)
            if claim is None:
                return await self.app(scope, receive, send)
            claim_id, saved = claim
            if saved is not None:
                response = Response(saved.body, saved.status, media_type="application/json")
                return await response(scope, receive, send)
            if claim_id is not None:
                break
            if attempt < WAIT_SECONDS * 2:
                await anyio.sleep(0.5)
        else:
            busy = JSONResponse({"error": {
                "code": "still_processing",
                "message": "Предыдущее сохранение ещё выполняется. Попробуйте через минуту"}}, 503)
            return await busy(scope, receive, send)

        messages: list = []

        async def capture(message):
            messages.append(message)

        try:
            await self.app(scope, receive, capture)
        except Exception:
            await run_in_threadpool(_finish, claim_id, None)
            raise
        status = messages[0]["status"] if messages else 500
        if 200 <= status < 300:
            body = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
            await run_in_threadpool(_finish, claim_id, status, body.decode())
        else:
            await run_in_threadpool(_finish, claim_id, None)
        for message in messages:
            await send(message)
