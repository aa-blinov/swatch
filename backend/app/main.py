import logging
import os
import sys
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import StatementError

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
        "CREATE INDEX IF NOT EXISTS idx_sr_user_mat_status ON stock_reservations (user_id, material_id, status)",
        "CREATE INDEX IF NOT EXISTS idx_sr_user_proj_status ON stock_reservations (user_id, project_id, status)",
        "CREATE INDEX IF NOT EXISTS idx_ws_user_proj ON work_sessions (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_ma_owner ON media_assets (user_id, owner_type, owner_id)",
        "CREATE INDEX IF NOT EXISTS idx_op_user_proj ON order_projects (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_pm_user_proj ON project_materials (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_mc_user_proj ON material_consumptions (user_id, project_id)",
        "CREATE INDEX IF NOT EXISTS idx_ci_user_col ON collection_items (user_id, collection_id, sort_order)",
        "CREATE INDEX IF NOT EXISTS idx_mat_user_arch ON materials (user_id, archived)",
        "CREATE INDEX IF NOT EXISTS idx_proj_user_arch ON projects (user_id, archived, status)",
        "CREATE INDEX IF NOT EXISTS idx_orders_user_arch ON orders (user_id, archived, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_sm_user_created ON stock_movements (user_id, created_at)",
        "CREATE INDEX IF NOT EXISTS idx_ws_user_status ON work_sessions (user_id, status)",
    )
    with engine.begin() as conn:
        for ddl in indexes:
            conn.execute(text(ddl))
    if "pytest" not in sys.modules and os.getenv("DISABLE_BACKGROUND_TASKS") != "1":
        start_pinterest_worker()
    yield


app = FastAPI(title="Swatch API", version="1.0.0", lifespan=lifespan)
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


@app.exception_handler(ValidationError)
async def validation_handler(_request: Request, exc: ValidationError) -> JSONResponse:
    msgs = "; ".join(f"{'.'.join(str(p) for p in e['loc'][1:])}: {e['msg']}"
                     for e in exc.errors())
    return JSONResponse(status_code=422,
                        content={"error": {"code": "validation_error", "message": msgs}})
