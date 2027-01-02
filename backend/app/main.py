import logging
import os
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import DataError, IntegrityError, OperationalError, StatementError

from app.api.routes import router
from app.core.config import get_settings
from app.core.errors import ApiError
from app.core.idempotency import IdempotencyMiddleware
from app.database.models import Base
from app.database.session import engine
from app.mcp.oauth import oauth_router
from app.mcp.router import mcp_router
from app.services.pinterest_worker import start_pinterest_worker

logger = logging.getLogger("swatch")
if "pytest" not in sys.modules and not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(levelname)s: %(name)s - %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Для локальной разработки; в проде таблицы создаёт Alembic-миграция.
    Base.metadata.create_all(bind=engine)
    indexes = (
        "CREATE INDEX IF NOT EXISTS idx_sm_user_mat_type ON stock_movements (user_id, material_id, type)",
        "CREATE INDEX IF NOT EXISTS idx_sm_user_mat_batch ON stock_movements (user_id, material_id, batch_id)",
        "CREATE INDEX IF NOT EXISTS idx_ws_user_proj ON work_sessions (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_ma_owner ON media_assets (user_id, owner_type, owner_id)",
        "CREATE INDEX IF NOT EXISTS ix_order_projects_order_id ON order_projects (order_id)",
        "CREATE INDEX IF NOT EXISTS idx_op_user_proj ON order_projects (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_pm_user_proj ON project_materials (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_mc_user_proj ON material_consumptions (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_ci_user_col ON collection_items (user_id, collection_id, sort_order)",
        "CREATE INDEX IF NOT EXISTS idx_sr_user_mat_active ON stock_reservations (user_id, material_id) WHERE status = 'active'",
        "CREATE INDEX IF NOT EXISTS idx_sr_user_proj_active ON stock_reservations (user_id, project_id) WHERE status = 'active'",
        "CREATE INDEX IF NOT EXISTS idx_mat_user_active ON materials (user_id, created_at DESC) WHERE NOT archived",
        "CREATE INDEX IF NOT EXISTS idx_proj_user_active ON projects (user_id, status, created_at DESC) WHERE NOT archived",
        "CREATE INDEX IF NOT EXISTS idx_orders_user_active ON orders (user_id, status, deadline) WHERE NOT archived",
        "CREATE INDEX IF NOT EXISTS idx_ci_feed_active ON collection_items (user_id, collection_id, sort_order) WHERE NOT archived AND kind = 'media'",
        "CREATE INDEX IF NOT EXISTS idx_sm_user_created_desc ON stock_movements (user_id, created_at DESC)",
        "CREATE INDEX IF NOT EXISTS idx_ws_user_active ON work_sessions (user_id) WHERE status IN ('running', 'paused')",
        "CREATE INDEX IF NOT EXISTS idx_shop_user_needed ON shopping_items (user_id) WHERE NOT archived AND status != 'purchased'",
    )
    with engine.begin() as conn:
        for ddl in indexes:
            conn.execute(text(ddl))
    if "pytest" not in sys.modules and os.getenv("DISABLE_BACKGROUND_TASKS") != "1":
        start_pinterest_worker()
    yield


app = FastAPI(title="Lapka API", version="1.0.0", lifespan=lifespan)
app.add_middleware(IdempotencyMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500)
_settings = get_settings()
if _settings.cors_origins:
    app.add_middleware(
        CORSMiddleware, allow_origins=_settings.cors_origins,
        allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
app.include_router(router, prefix="/api/v1")
app.include_router(oauth_router)
app.include_router(mcp_router)


@app.get("/api/v1/health")
def health() -> dict:
    return {"status": "ok"}


@app.exception_handler(ApiError)
async def api_error_handler(_request: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status,
                        content={"error": {"code": exc.code, "message": exc.message}})


@app.exception_handler(ValueError)
@app.exception_handler(StatementError)
async def bad_id_handler(_request: Request, exc: Exception) -> JSONResponse:
    # Битая ссылка: вместо идентификатора мусор. Это «не найдено», а не поломка сервера
    if not any(m in str(exc) for m in ("hexadecimal UUID string", "syntax for type uuid")):
        raise exc
    return JSONResponse(status_code=404,
                        content={"error": {"code": "not_found", "message": "Запись не найдена"}})


@app.exception_handler(DataError)
@app.exception_handler(OverflowError)
async def bad_value_handler(_request: Request, exc: Exception) -> JSONResponse:
    # Число не помещается в поле, текст длиннее поля или с нулевым байтом
    if "syntax for type uuid" in str(exc):
        return await bad_id_handler(_request, exc)
    logger.warning("Value rejected: %s", str(exc).splitlines()[0][:200])
    return JSONResponse(status_code=422, content={"error": {
        "code": "invalid_value", "message": "Слишком длинный текст или слишком большое число"}})


@app.exception_handler(IntegrityError)
async def conflict_handler(_request: Request, exc: Exception) -> JSONResponse:
    logger.warning("Constraint violated: %s", str(exc).splitlines()[0][:200])
    return JSONResponse(status_code=409, content={"error": {
        "code": "conflict", "message": "Запись уже изменили в другом месте. Обновите экран и повторите"}})


@app.exception_handler(OperationalError)
async def busy_handler(_request: Request, exc: OperationalError) -> JSONResponse:
    if "lock timeout" not in str(exc):
        raise exc
    return JSONResponse(status_code=503, content={"error": {
        "code": "still_processing", "message": "Предыдущее сохранение ещё выполняется. Попробуйте через минуту"}})


@app.exception_handler(RequestValidationError)
@app.exception_handler(ValidationError)
async def validation_handler(_request: Request, exc: RequestValidationError | ValidationError) -> JSONResponse:
    # Наши проверки уже говорят по-человечески, остальное называет поле и причину
    own = [str(e["ctx"]["error"]) for e in exc.errors() if e["type"] == "value_error"]
    msgs = own[0] if own else "Проверьте введённые данные: {}".format("; ".join(
        f"{'.'.join(str(p) for p in e['loc'][1:])}: {e['msg']}" for e in exc.errors()))
    return JSONResponse(status_code=422,
                        content={"error": {"code": "validation_error", "message": msgs}})
