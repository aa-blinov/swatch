import logging
import os
import sys
import threading

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select, text

from app.api.routes import router
from app.core.config import get_settings
from app.core.errors import ApiError
from app.database.models import Base, Collection, PinterestBoardLink, PinterestConnection
from app.database.session import SessionLocal, engine
from app.services.pinterest import is_configured as pinterest_is_configured
from app.services.pinterest import is_public_board_link, sync_board_link, sync_public_board_link

logger = logging.getLogger("swatch")
if "pytest" not in sys.modules and not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(levelname)s: %(name)s - %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
_pinterest_stop = threading.Event()

app = FastAPI(title="Swatch API", version="1.0.0")
app.add_middleware(GZipMiddleware, minimum_size=500)
_settings = get_settings()
if _settings.cors_origins:
    app.add_middleware(
        CORSMiddleware, allow_origins=_settings.cors_origins,
        allow_credentials=True, allow_methods=["*"], allow_headers=["*"])
app.include_router(router, prefix="/api/v1")


def _pinterest_sync_loop() -> None:
    while not _pinterest_stop.wait(1800):
        settings = get_settings()
        try:
            with SessionLocal() as db:
                links = db.execute(
                    select(PinterestBoardLink)
                    .join(Collection, Collection.id == PinterestBoardLink.collection_id)
                    .where(PinterestBoardLink.auto_sync.is_(True), ~Collection.archived)
                ).scalars().all()
                for link in links:
                    try:
                        if is_public_board_link(link):
                            sync_public_board_link(db, link.user_id, link, limit=25)
                        elif pinterest_is_configured(settings):
                            conn = db.execute(
                                select(PinterestConnection).where(PinterestConnection.user_id == link.user_id)
                            ).scalar_one_or_none()
                            if conn:
                                sync_board_link(db, link.user_id, conn, link, settings, limit=25)
                    except Exception as exc:
                        logger.warning("Pinterest auto-sync failed for link %s: %s", link.id, exc)
                        try:
                            link.last_error = str(exc)[:240]
                            db.commit()
                        except Exception:
                            db.rollback()
        except Exception as exc:
            logger.warning("Pinterest auto-sync loop error: %s", exc)


@app.on_event("startup")
def _create_tables() -> None:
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
    )
    with engine.begin() as conn:
        for ddl in indexes:
            conn.execute(text(ddl))
    if "pytest" not in sys.modules and os.getenv("DISABLE_BACKGROUND_TASKS") != "1":
        t = threading.Thread(target=_pinterest_sync_loop, daemon=True, name="pinterest-auto-sync")
        t.start()


@app.get("/api/v1/health")
def health() -> dict:
    return {"status": "ok"}


@app.exception_handler(ApiError)
async def api_error_handler(_request: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status,
                        content={"error": {"code": exc.code, "message": exc.message}})


@app.exception_handler(ValidationError)
async def validation_handler(_request: Request, exc: ValidationError) -> JSONResponse:
    msgs = "; ".join(f"{'.'.join(str(p) for p in e['loc'][1:])}: {e['msg']}"
                     for e in exc.errors())
    return JSONResponse(status_code=422,
                        content={"error": {"code": "validation_error", "message": msgs}})
