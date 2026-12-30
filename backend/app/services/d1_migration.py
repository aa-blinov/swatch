"""Временный модуль одноразового импорта данных из Cloudflare D1/R2 в PostgreSQL/диск."""
from __future__ import annotations

import hmac
import json
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import err
from app.database.models import (
    Category,
    Collection,
    CollectionItem,
    FabricCut,
    JournalEntry,
    Material,
    MaterialBatch,
    MaterialConsumption,
    MediaAsset,
    Order,
    OrderProject,
    Pattern,
    PinterestBoardLink,
    PinterestConnection,
    PinterestSyncedPin,
    Project,
    ProjectCostSnapshot,
    ProjectExpense,
    ProjectMaterial,
    ProjectPattern,
    ShoppingItem,
    StockMovement,
    StockReservation,
    StorageLocation,
    Tag,
    User,
    UserSettings,
    WorkSession,
    WorkStage,
)
from app.database.session import get_db

router = APIRouter()

MONEY_COLS = {
    "unit_cost",
    "planned_unit_cost",
    "unit_cost_snapshot",
    "hourly_rate",
    "amount",
    "purchase_cost",
    "cost_share",
    "estimated_cost",
    "total_cost",
    "total_price",
    "prepayment",
}
JSON_COLS = {"tags", "colors", "project_types", "media_ids", "breakdown"}
BOOL_COLS = {"archived", "decatized", "is_irregular", "has_unknown_costs", "is_current", "auto_sync"}
EMPTY_TO_NONE_COLS = {
    ("users", "email"),
    ("material_batches", "idempotency_key"),
    ("stock_movements", "idempotency_key"),
    ("material_consumptions", "idempotency_key"),
    ("shopping_items", "auto_key"),
}

MIGRATION_MODELS = [
    User,
    UserSettings,
    Category,
    StorageLocation,
    Tag,
    MediaAsset,
    Material,
    MaterialBatch,
    FabricCut,
    Project,
    ProjectMaterial,
    StockMovement,
    StockReservation,
    WorkStage,
    WorkSession,
    ProjectExpense,
    MaterialConsumption,
    ProjectCostSnapshot,
    Collection,
    CollectionItem,
    Pattern,
    ProjectPattern,
    JournalEntry,
    ShoppingItem,
    Order,
    OrderProject,
    PinterestConnection,
    PinterestBoardLink,
    PinterestSyncedPin,
]


def _check_token(request: Request) -> None:
    expected = get_settings().migration_token
    if not expected:
        raise err("not_found", "Эндпоинт не найден", 404)
    provided = request.headers.get("x-migration-token", "")
    if not provided or not hmac.compare_digest(provided, expected):
        raise err("forbidden", "Неверный токен миграции", 403)


def _coerce_value(table_name: str, col, raw: Any) -> Any:
    if (table_name, col.name) in EMPTY_TO_NONE_COLS and raw == "":
        return None
    if raw is None:
        return None
    if col.name in BOOL_COLS:
        if isinstance(raw, bool):
            return raw
        if isinstance(raw, (int, float)):
            return int(raw) != 0
        if isinstance(raw, str):
            return raw.strip().lower() in ("1", "true", "yes")
        return bool(raw)
    if col.name in JSON_COLS:
        if isinstance(raw, str):
            try:
                return json.loads(raw)
            except Exception:
                return {} if col.name == "breakdown" else []
        return raw
    if col.name in MONEY_COLS:
        if raw == "":
            return None
        return Decimal(str(raw)) / Decimal(100)
    tname = type(col.type).__name__
    if "Uuid" in tname or "UUID" in tname or col.name.endswith("_id"):
        if raw == "":
            return None
        return uuid.UUID(str(raw))
    if "DateTime" in tname:
        if raw == "":
            return None
        if isinstance(raw, str):
            dt = datetime.fromisoformat(raw)
            return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
        return raw
    if "Numeric" in tname:
        if raw == "":
            return None
        return Decimal(str(raw))
    if "Integer" in tname:
        if raw == "":
            return None
        return int(raw)
    return raw


def _existing_pks(db: Session, model) -> set[uuid.UUID]:
    return set(db.execute(select(model.id)).scalars().all())


def _build_fk_sets(db: Session, models_by_name: dict[str, Any]) -> dict[str, set[uuid.UUID]]:
    return {name: _existing_pks(db, m) for name, m in models_by_name.items()}


def _sanitize_nullable_fks(model, values: dict[str, Any], fk_sets: dict[str, set[uuid.UUID]]) -> None:
    for fk in model.__table__.foreign_keys:
        col_name = fk.parent.name
        col = model.__table__.columns[col_name]
        if not col.nullable:
            continue
        target_table = fk.column.table.name
        val = values.get(col_name)
        if val is not None and target_table in fk_sets and val not in fk_sets[target_table]:
            values[col_name] = None


@router.post("/admin/migrate-from-d1/db")
async def migrate_d1_db(request: Request, db: Session = Depends(get_db)):
    _check_token(request)
    payload = await request.json()
    tables_data: dict[str, list[dict[str, Any]]] = payload.get("tables") or {}
    models_by_name = {m.__tablename__: m for m in MIGRATION_MODELS}
    fk_sets = _build_fk_sets(db, models_by_name)
    inserted: dict[str, int] = {}

    for model in MIGRATION_MODELS:
        tname = model.__tablename__
        rows = tables_data.get(tname) or []
        if not rows:
            inserted[tname] = 0
            continue
        existing = fk_sets[tname]
        count = 0

        if tname == "categories":
            pending = []
            for row in rows:
                try:
                    rid = uuid.UUID(str(row["id"]))
                except Exception:  # noqa: S112
                    continue
                if rid in existing:
                    continue
                pending.append((rid, row))
            while pending:
                progressed = False
                next_pending = []
                for rid, row in pending:
                    raw_pid = row.get("parent_id")
                    pid = uuid.UUID(str(raw_pid)) if raw_pid else None
                    if pid is None or pid in existing:
                        values = {
                            col.name: _coerce_value(tname, col, row.get(col.name))
                            for col in model.__table__.columns
                            if col.name in row
                        }
                        values["id"] = rid
                        values["parent_id"] = pid
                        db.add(model(**values))
                        existing.add(rid)
                        count += 1
                        progressed = True
                    else:
                        next_pending.append((rid, row))
                db.flush()
                if not progressed:
                    for rid, row in next_pending:
                        values = {
                            col.name: _coerce_value(tname, col, row.get(col.name))
                            for col in model.__table__.columns
                            if col.name in row
                        }
                        values["id"] = rid
                        values["parent_id"] = None
                        db.add(model(**values))
                        existing.add(rid)
                        count += 1
                    db.flush()
                    break
                pending = next_pending
            inserted[tname] = count
            continue

        for row in rows:
            if not row.get("id"):
                continue
            try:
                rid = uuid.UUID(str(row["id"]))
            except Exception:  # noqa: S112
                continue
            if rid in existing:
                continue
            values = {
                col.name: _coerce_value(tname, col, row.get(col.name))
                for col in model.__table__.columns
                if col.name in row
            }
            values["id"] = rid
            _sanitize_nullable_fks(model, values, fk_sets)
            # Защита от отсутствующего обязательного FK (грязные строки из SQLite без FK)
            skip = False
            for fk in model.__table__.foreign_keys:
                col_name = fk.parent.name
                col = model.__table__.columns[col_name]
                if col.nullable:
                    continue
                target_table = fk.column.table.name
                val = values.get(col_name)
                if val is None or (target_table in fk_sets and val not in fk_sets[target_table]):
                    skip = True
                    break
            if skip:
                continue
            db.add(model(**values))
            existing.add(rid)
            count += 1
        db.flush()
        inserted[tname] = count

    db.commit()
    totals = {
        key: len(fk_sets[key])
        for key in ("users", "materials", "projects", "orders", "collections", "media_assets")
    }
    return {"inserted": inserted, "totals": totals}


@router.post("/admin/migrate-from-d1/media")
async def migrate_d1_media(request: Request, user_id: str, filename: str):
    _check_token(request)
    try:
        uid = uuid.UUID(user_id)
    except Exception:
        raise err("invalid_user_id", "Некорректный user_id", 400)
    clean_name = Path(filename).name
    if (
        not clean_name
        or clean_name != filename
        or "/" in filename
        or "\\" in filename
        or ".." in filename
    ):
        raise err("invalid_filename", "Некорректное имя файла", 400)
    raw = await request.body()
    if not raw:
        raise err("empty_body", "Пустой файл", 400)
    dest_dir = get_settings().media_dir / str(uid)
    dest_dir.mkdir(parents=True, exist_ok=True)
    (dest_dir / clean_name).write_bytes(raw)
    return {"ok": True, "bytes": len(raw)}
