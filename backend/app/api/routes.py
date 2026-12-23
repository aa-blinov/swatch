import csv
import hashlib
import io
import json
import uuid
import zipfile
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from fastapi import APIRouter, Depends, File, Request, UploadFile
from fastapi.responses import FileResponse, Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, verify_csrf
from app.api.schemas import (
    AdjustmentIn,
    BatchIn,
    CollectionIn,
    CollectionItemIn,
    CompleteIn,
    ConsumptionIn,
    CurrentProjectIn,
    CutIn,
    ExpenseIn,
    JournalIn,
    LoginIn,
    MaterialIn,
    NameIn,
    OrderIn,
    OrderPatch,
    PatternIn,
    ProjectIn,
    ProjectMaterialIn,
    PurchaseIn,
    QuickMaterialIn,
    ReorderIn,
    ReservationIn,
    SessionManualIn,
    SessionPatch,
    SessionStartIn,
    SettingsPatch,
    ShoppingIn,
    StageChangeIn,
    TestEmailIn,
    TimerEventIn,
)
from app.core.config import get_settings
from app.core.errors import err
from app.core.security import hash_password, new_token, token_hash, verify_password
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
    UserSession,
    UserSettings,
    WorkSession,
    WorkStage,
)
from app.database.seed import seed_user_defaults
from app.database.session import get_db
from app.services import inventory as inv
from app.services.costing import money, project_cost
from app.services.emailer import send_email
from app.services.media import media_path, process_upload
from app.services.projects import change_status, complete_project, duplicate_project, get_project
from app.services.timer import (
    active_session,
    change_stage,
    complete_session,
    elapsed_seconds,
    labor_cost,
    manual_session,
    pause_session,
    resume_session,
    start_session,
)

router = APIRouter(dependencies=[Depends(verify_csrf)])
login_attempts: dict[str, list[datetime]] = {}


def uq(value) -> uuid.UUID | None:
    if value is None:
        return None
    if isinstance(value, uuid.UUID):
        return value
    return uuid.UUID(str(value))


def ser(obj, extra: dict | None = None) -> dict:
    out = {}
    for col in obj.__table__.columns:
        v = getattr(obj, col.name)
        if isinstance(v, uuid.UUID):
            v = str(v)
        elif isinstance(v, Decimal):
            v = float(v)
        elif isinstance(v, datetime):
            v = v.isoformat()
        out[col.name] = v
    if extra:
        out.update(extra)
    return out


def own(db: Session, model, user_id, item_id, label="Запись"):
    obj = db.get(model, uq(item_id))
    if not obj or getattr(obj, "user_id", None) != user_id:
        raise err("not_found", f"{label} не найдена", 404)
    return obj


def paginate(request: Request, items: list, total: int) -> dict:
    page = int(request.query_params.get("page", 1))
    size = int(request.query_params.get("page_size", 50))
    return {"items": items, "total": total, "page": page, "page_size": size}


def page_params(request: Request) -> tuple[int, int]:
    return (max(1, int(request.query_params.get("page", 1))),
            min(200, max(1, int(request.query_params.get("page_size", 50)))))


def primary_media_url(db: Session, media_id) -> str | None:
    return f"/api/v1/media/{media_id}/content?variant=thumb" if media_id else None


# ---------------------------------------------------------------- auth / settings
def issue_session(db: Session, response: Response, user: User) -> None:
    token = new_token()
    csrf = new_token()
    ttl = timedelta(days=get_settings().session_ttl_days)
    db.add(UserSession(user_id=user.id, token_hash=token_hash(token),
                       csrf_hash=token_hash(csrf),
                       expires_at=datetime.now(UTC) + ttl))
    db.flush()
    secure = get_settings().cookie_secure
    response.set_cookie("swatch_session", token, httponly=True, secure=secure,
                        samesite="lax", path="/", max_age=int(ttl.total_seconds()))
    response.set_cookie("swatch_csrf", csrf, httponly=False, secure=secure,
                        samesite="lax", path="/", max_age=int(ttl.total_seconds()))


@router.get("/auth/state")
def auth_state(db: Session = Depends(get_db)):
    count = db.execute(select(func.count(User.id))).scalar_one()
    return {"needs_setup": count == 0}


@router.post("/auth/bootstrap")
def bootstrap(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    if db.execute(select(func.count(User.id))).scalar_one() > 0:
        raise err("bootstrap_disabled", "Владелец уже создан", 409)
    if len(body.password) < 8:
        raise err("weak_password", "Пароль должен содержать не менее 8 символов")
    user = User(username=body.username.strip(), password_hash=hash_password(body.password))
    db.add(user)
    db.flush()
    seed_user_defaults(db, user.id)
    db.commit()
    issue_session(db, response, user)
    db.commit()
    return {"username": user.username, "needs_setup": False}


@router.post("/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    key = f"{request.client.host if request.client else '?'}:{body.username}"
    now = datetime.now(UTC)
    attempts = [t for t in login_attempts.get(key, []) if now - t < timedelta(minutes=5)]
    if len(attempts) >= 10:
        raise err("too_many_attempts", "Слишком много попыток входа. Попробуйте позже", 429)
    user = db.execute(select(User).where(User.username == body.username.strip())).scalar_one_or_none()
    if not user or not verify_password(user.password_hash, body.password):
        attempts.append(now)
        login_attempts[key] = attempts
        raise err("invalid_credentials", "Неверный логин или пароль", 401)
    login_attempts.pop(key, None)
    issue_session(db, response, user)
    db.commit()
    return {"username": user.username}


@router.post("/auth/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db),
           user: User = Depends(get_current_user)):
    token = request.cookies.get("swatch_session", "")
    sess = db.execute(select(UserSession).where(
        UserSession.token_hash == token_hash(token))).scalar_one_or_none()
    if sess:
        db.delete(sess)
        db.commit()
    response.delete_cookie("swatch_session", path="/")
    response.delete_cookie("swatch_csrf", path="/")
    return {"ok": True}


@router.get("/auth/me")
def me(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = user.settings
    return {"id": str(user.id), "username": user.username, "display_name": user.display_name,
            "settings": ser(s) if s else {}}


@router.post("/auth/test-email")
def test_email(body: TestEmailIn, user: User = Depends(get_current_user)):
    """Проверка SMTP владельцем: тестовое письмо на указанный адрес."""
    if "@" not in body.to:
        raise err("invalid_email", "Некорректный адрес электронной почты")
    send_email(body.to, "Swatch: проверка почты",
               "Настройки SMTP в Swatch работают: письма отправляются.")
    return {"sent": True, "to": body.to}


@router.get("/settings")
def get_settings_ep(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return ser(user.settings)


@router.patch("/settings")
def patch_settings(body: SettingsPatch, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    s = user.settings
    data = body.model_dump(exclude_none=True)
    if "display_name" in data:
        user.display_name = data.pop("display_name")
    for k, v in data.items():
        setattr(s, k, v)
    s.version += 1
    db.commit()
    return ser(s)


# ---------------------------------------------------------------- dictionaries
@router.get("/categories")
def list_categories(db: Session = Depends(get_db), user: User = Depends(get_current_user),
                    include_archived: bool = False):
    stmt = select(Category).where(Category.user_id == user.id)
    if not include_archived:
        stmt = stmt.where(~Category.archived)
    rows = db.execute(stmt.order_by(Category.sort_order, Category.name)).scalars().all()
    return [ser(r) for r in rows]


@router.post("/categories")
def create_category(body: NameIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = Category(user_id=user.id, name=body.name.strip(), parent_id=uq(body.parent_id),
                 sort_order=body.sort_order)
    db.add(c)
    db.commit()
    return ser(c)


@router.patch("/categories/{item_id}")
def patch_category(item_id: str, body: NameIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    c = own(db, Category, user.id, item_id, "Категория")
    c.name = body.name.strip() or c.name
    if body.parent_id is not None:
        c.parent_id = uq(body.parent_id)
    c.sort_order = body.sort_order
    c.version += 1
    db.commit()
    return ser(c)


@router.delete("/categories/{item_id}")
def archive_category(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Category, user.id, item_id, "Категория")
    c.archived = True
    c.version += 1
    db.commit()
    return ser(c)


@router.get("/storage-locations")
def list_storage(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(select(StorageLocation).where(
        StorageLocation.user_id == user.id, ~StorageLocation.archived)).scalars().all()
    return [ser(r) for r in rows]


@router.post("/storage-locations")
def create_storage(body: NameIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = StorageLocation(user_id=user.id, name=body.name.strip())
    db.add(s)
    db.commit()
    return ser(s)


@router.get("/tags")
def list_tags(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    known = {t.name for t in db.execute(select(Tag).where(Tag.user_id == user.id)).scalars().all()}
    for src in (Material, Project, Collection):
        for row in db.execute(select(src).where(src.user_id == user.id)).scalars().all():
            known.update(row.tags or [])
    return sorted(known)


@router.get("/work-stages")
def list_stages(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(select(WorkStage).where(
        WorkStage.user_id == user.id, ~WorkStage.archived).order_by(WorkStage.sort_order)).scalars().all()
    return [ser(r) for r in rows]


@router.post("/work-stages")
def create_stage(body: NameIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = WorkStage(user_id=user.id, name=body.name.strip(), sort_order=body.sort_order)
    db.add(s)
    db.commit()
    return ser(s)


@router.delete("/work-stages/{item_id}")
def delete_stage(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = own(db, WorkStage, user.id, item_id, "Этап")
    s.archived = True
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- materials
def material_extra(db: Session, m: Material) -> dict:
    batches = db.execute(select(MaterialBatch).where(MaterialBatch.material_id == m.id)).scalars().all()
    unit_cost = None
    for b in batches:
        if b.unit_cost is not None:
            unit_cost = float(b.unit_cost)
            break
    last_used = db.execute(select(func.max(StockMovement.created_at)).where(
        StockMovement.material_id == m.id, StockMovement.type == "consumption")).scalar_one()
    cuts = db.execute(select(FabricCut).where(
        FabricCut.material_id == m.id, FabricCut.status == "active")).scalars().all()
    media_dims = {}
    if m.primary_media_id:
        media = db.get(MediaAsset, m.primary_media_id)
        if media:
            media_dims = {"primary_media_width": media.width, "primary_media_height": media.height}
    return {
        "actual_qty": float(inv.actual_stock(db, m.user_id, m.id)),
        "reserved_qty": float(inv.reserved_stock(db, m.user_id, m.id)),
        "free_qty": float(inv.free_stock(db, m.user_id, m.id)),
        "unit_cost": unit_cost,
        **media_dims,
        "primary_media_url": primary_media_url(db, m.primary_media_id),
        "cuts": [ser(c) for c in cuts],
        "last_used_at": last_used.isoformat() if last_used else None,
        "batches_count": len(batches),
    }


def descendant_category_ids(db: Session, root_id: uuid.UUID) -> set[uuid.UUID]:
    ids = {root_id}
    changed = True
    all_cats = db.execute(select(Category)).scalars().all()
    while changed:
        changed = False
        for c in all_cats:
            if c.parent_id in ids and c.id not in ids:
                ids.add(c.id)
                changed = True
    return ids


@router.get("/materials")
def list_materials(request: Request, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    q = (request.query_params.get("q") or "").lower()
    category_id = request.query_params.get("category_id")
    archived = request.query_params.get("archived") == "true"
    has_stock = request.query_params.get("has_stock")
    min_cut = request.query_params.get("min_cut_length_mm")
    min_width = request.query_params.get("min_width_mm")
    tag = request.query_params.get("tag") or ""
    min_price = request.query_params.get("min_price")
    max_price = request.query_params.get("max_price")
    sort = request.query_params.get("sort", "created_desc")
    stmt = select(Material).where(Material.user_id == user.id, Material.archived == archived)
    if category_id:
        ids = descendant_category_ids(db, uq(category_id))
        stmt = stmt.where(Material.category_id.in_(ids))
    if min_width:
        stmt = stmt.where(Material.width_mm >= int(min_width))
    materials = db.execute(stmt).scalars().all()
    out = []
    for m in materials:
        extra = material_extra(db, m)
        hay = " ".join([m.name, m.composition, m.fabric_type, m.manufacturer,
                        " ".join(m.colors or []), " ".join(m.tags or [])]).lower()
        if q and q not in hay:
            continue
        if tag and tag not in (m.tags or []):
            continue
        if has_stock == "true" and extra["actual_qty"] <= 0:
            continue
        if has_stock == "false" and extra["actual_qty"] > 0:
            continue
        if min_cut and not any(c["remaining_length_mm"] >= int(min_cut) for c in extra["cuts"]):
            continue
        if min_price and (extra["unit_cost"] is None or extra["unit_cost"] < float(min_price)):
            continue
        if max_price and (extra["unit_cost"] is None or extra["unit_cost"] > float(max_price)):
            continue
        out.append(ser(m, extra))
    keys = {
        "created_desc": lambda x: x["created_at"], "name": lambda x: x["name"].lower(),
        "price": lambda x: x["unit_cost"] or -1, "qty": lambda x: x["actual_qty"],
        "last_used": lambda x: x["last_used_at"] or "",
    }
    out.sort(key=keys.get(sort, keys["created_desc"]), reverse=sort != "name")
    page, size = page_params(request)
    total = len(out)
    return paginate(request, out[(page - 1) * size: page * size], total)


@router.post("/materials")
def create_material(body: MaterialIn, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    data = body.model_dump()
    data["category_id"] = uq(data.get("category_id"))
    data["storage_location_id"] = uq(data.get("storage_location_id"))
    data["primary_media_id"] = uq(data.get("primary_media_id"))
    data.pop("archived", None)
    m = Material(user_id=user.id, **data)
    db.add(m)
    db.flush()
    for t in (m.tags or []):
        if not db.execute(select(Tag).where(Tag.user_id == user.id, Tag.name == t)).scalar_one_or_none():
            db.add(Tag(user_id=user.id, name=t))
    db.commit()
    return ser(m, material_extra(db, m))


@router.post("/materials/quick")
def quick_material(body: QuickMaterialIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    unit_cost = body.unit_cost
    if unit_cost is None and body.total_cost is not None and body.qty:
        unit_cost = body.total_cost / Decimal(body.qty)
    m = Material(user_id=user.id, name=body.name.strip(), category_id=uq(body.category_id),
                 material_type=body.material_type, base_unit=body.unit,
                 width_mm=body.width_mm, primary_media_id=uq(body.media_id))
    db.add(m)
    db.flush()
    if body.qty and body.qty > 0:
        cuts = list(body.cuts or [])
        if body.material_type == "fabric" and not cuts and body.width_mm:
            cuts = [{"length_mm": int(body.qty * 1000), "width_mm": body.width_mm}]
        inv.receive_batch(db, user_id=user.id, material=m, qty=Decimal(body.qty),
                          unit=body.unit, unit_cost=unit_cost, cuts=cuts)
    db.commit()
    return ser(m, material_extra(db, m))


@router.get("/materials/{item_id}")
def get_material_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    batches = db.execute(select(MaterialBatch).where(
        MaterialBatch.material_id == m.id).order_by(MaterialBatch.purchased_at.desc())).scalars().all()
    cuts = db.execute(select(FabricCut).where(FabricCut.material_id == m.id)).scalars().all()
    media = db.execute(select(MediaAsset).where(
        MediaAsset.user_id == user.id, MediaAsset.owner_type == "material",
        MediaAsset.owner_id == m.id).order_by(MediaAsset.sort_order)).scalars().all()
    usage = db.execute(select(StockMovement).where(
        StockMovement.material_id == m.id, StockMovement.type == "consumption")
        .order_by(StockMovement.created_at.desc()).limit(50)).scalars().all()
    return {
        **ser(m, material_extra(db, m)),
        "batches": [ser(b) for b in batches],
        "all_cuts": [ser(c) for c in cuts],
        "media": [ser(x, {"url": f"/api/v1/media/{x.id}/content?variant=thumb"}) for x in media],
        "usage": [ser(u) for u in usage],
    }


@router.patch("/materials/{item_id}")
def patch_material(item_id: str, body: MaterialIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    for k, v in body.model_dump().items():
        if v is not None or k in ("category_id", "storage_location_id", "primary_media_id",
                                  "width_mm", "density_gm2", "repeat_mm", "shrinkage_percent",
                                  "units_per_package"):
            if k in ("category_id", "storage_location_id", "primary_media_id"):
                v = uq(v)
            setattr(m, k, v)
    m.version += 1
    db.commit()
    return ser(m, material_extra(db, m))


@router.post("/materials/{item_id}/batches")
def add_batch(item_id: str, body: BatchIn, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    batch = inv.receive_batch(
        db, user_id=user.id, material=m, qty=Decimal(body.qty), unit=body.unit,
        unit_cost=body.unit_cost, currency=body.currency, supplier=body.supplier,
        purchased_at=body.purchased_at, cuts=body.cuts, comment=body.comment)
    db.commit()
    return ser(batch)


@router.get("/materials/{item_id}/batches")
def list_batches(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    rows = db.execute(select(MaterialBatch).where(MaterialBatch.material_id == m.id)).scalars().all()
    return [ser(b) for b in rows]


@router.post("/materials/{item_id}/cuts")
def add_cut(item_id: str, body: CutIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    cut = FabricCut(user_id=user.id, material_id=m.id, batch_id=uq(body.batch_id),
                    length_mm=body.length_mm, width_mm=body.width_mm,
                    remaining_length_mm=body.length_mm, is_irregular=body.is_irregular,
                    description=body.description)
    db.add(cut)
    db.commit()
    return ser(cut)


@router.post("/fabric-cuts/{cut_id}/split")
def split_cut_ep(cut_id: str, body: dict, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    cut = own(db, FabricCut, user.id, cut_id, "Отрез")
    new_cut = inv.split_cut(db, user_id=user.id, cut=cut,
                            new_length_mm=int(body.get("new_length_mm", 0)),
                            description=body.get("description", ""))
    db.commit()
    return ser(new_cut)


@router.post("/stock-movements/adjustment")
def adjustment(body: AdjustmentIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = inv.get_material(db, user.id, uq(body.material_id))
    inv.check_unit(m, body.unit)
    batch = inv.get_batch(db, user.id, uq(body.batch_id)) if body.batch_id else None
    new_qty = inv.actual_stock(db, user.id, m.id, batch.id if batch else None) + Decimal(body.qty_delta)
    if new_qty < 0:
        raise err("insufficient_stock", "Корректировка уводит остаток в минус")
    mv = inv.add_movement(db, user_id=user.id, material_id=m.id, type_="adjustment",
                          qty=Decimal(body.qty_delta), unit=body.unit,
                          batch_id=batch.id if batch else None, comment=body.comment,
                          idempotency_key=body.idempotency_key)
    db.commit()
    return ser(mv)


@router.get("/stock-movements")
def list_movements(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(StockMovement).where(StockMovement.user_id == user.id)
    if request.query_params.get("material_id"):
        stmt = stmt.where(StockMovement.material_id == uq(request.query_params["material_id"]))
    if request.query_params.get("project_id"):
        stmt = stmt.where(StockMovement.project_id == uq(request.query_params["project_id"]))
    stmt = stmt.order_by(StockMovement.created_at.desc())
    rows = db.execute(stmt).scalars().all()
    page, size = page_params(request)
    return paginate(request, [ser(r) for r in rows[(page - 1) * size: page * size]], len(rows))


@router.post("/reservations")
def create_reservation_ep(body: ReservationIn, db: Session = Depends(get_db),
                          user: User = Depends(get_current_user)):
    project = get_project(db, user.id, uq(body.project_id))
    material = inv.get_material(db, user.id, uq(body.material_id))
    res = inv.create_reservation(
        db, user_id=user.id, project_id=project.id, material=material, qty=Decimal(body.qty),
        unit=body.unit, batch_id=uq(body.batch_id), cut_id=uq(body.cut_id),
        project_material_id=uq(body.project_material_id))
    db.commit()
    return ser(res)


@router.get("/reservations")
def list_reservations(request: Request, db: Session = Depends(get_db),
                      user: User = Depends(get_current_user)):
    stmt = select(StockReservation).where(StockReservation.user_id == user.id)
    if request.query_params.get("project_id"):
        stmt = stmt.where(StockReservation.project_id == uq(request.query_params["project_id"]))
    if request.query_params.get("status"):
        stmt = stmt.where(StockReservation.status == request.query_params["status"])
    rows = db.execute(stmt).scalars().all()
    return [ser(r) for r in rows]


@router.delete("/reservations/{item_id}")
def delete_reservation(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    res = own(db, StockReservation, user.id, item_id, "Резерв")
    inv.release_reservation(db, res)
    db.commit()
    return ser(res)


# ---------------------------------------------------------------- projects
def project_extra(db: Session, p: Project) -> dict:
    spent = sum(elapsed_seconds(s) for s in db.execute(select(WorkSession).where(
        WorkSession.project_id == p.id)).scalars().all())
    return {
        "primary_media_url": primary_media_url(db, p.primary_media_id),
        "total_work_seconds": spent,
        "materials_count": db.execute(select(func.count(ProjectMaterial.id)).where(
            ProjectMaterial.project_id == p.id)).scalar_one(),
    }


@router.get("/projects")
def list_projects(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(Project).where(Project.user_id == user.id)
    if request.query_params.get("status"):
        stmt = stmt.where(Project.status == request.query_params["status"])
    if request.query_params.get("archived") == "true":
        stmt = stmt.where(Project.archived.is_(True))
    else:
        stmt = stmt.where(Project.archived.is_(False))
    q = (request.query_params.get("q") or "").lower()
    rows = db.execute(stmt.order_by(Project.created_at.desc())).scalars().all()
    out = [ser(p, project_extra(db, p)) for p in rows if not q or q in p.name.lower()]
    page, size = page_params(request)
    return paginate(request, out[(page - 1) * size: page * size], len(out))


@router.post("/projects")
def create_project(body: ProjectIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = body.model_dump()
    data["primary_media_id"] = uq(data.get("primary_media_id"))
    rate = data.get("hourly_rate")
    if rate is None and user.settings and user.settings.hourly_rate is not None:
        rate = user.settings.hourly_rate
    p = Project(user_id=user.id, name=body.name.strip(), hourly_rate=rate,
                status=body.status or "idea",
                **{k: v for k, v in data.items() if k not in ("name", "status", "hourly_rate")})
    db.add(p)
    db.commit()
    return ser(p, project_extra(db, p))


@router.get("/projects/{item_id}")
def get_project_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    materials = []
    for pm in db.execute(select(ProjectMaterial).where(ProjectMaterial.project_id == p.id)).scalars().all():
        extra = {}
        if pm.material_id:
            material = db.get(Material, pm.material_id)
            if material:
                me = material_extra(db, material)
                extra = {"material_name": material.name, "actual_qty": me["actual_qty"],
                         "free_qty": me["free_qty"], "reserved_qty": me["reserved_qty"],
                         "unit_cost": me["unit_cost"],
                         "primary_media_url": me["primary_media_url"]}
        reserved = float(db.execute(select(func.coalesce(func.sum(StockReservation.qty), 0)).where(
            StockReservation.project_id == p.id,
            StockReservation.project_material_id == pm.id,
            StockReservation.status == "active")).scalar_one() or 0)
        materials.append(ser(pm, {**extra, "reserved_qty": reserved}))
    consumptions = db.execute(select(inv.MaterialConsumption).where(
        inv.MaterialConsumption.project_id == p.id)).scalars().all()
    expenses = db.execute(select(ProjectExpense).where(ProjectExpense.project_id == p.id)).scalars().all()
    sessions = db.execute(select(WorkSession).where(
        WorkSession.project_id == p.id).order_by(WorkSession.created_at.desc())).scalars().all()
    journal = db.execute(select(JournalEntry).where(
        JournalEntry.project_id == p.id).order_by(JournalEntry.created_at)).scalars().all()
    patterns = db.execute(select(ProjectPattern).where(ProjectPattern.project_id == p.id)).scalars().all()
    snap = db.execute(select(ProjectCostSnapshot).where(
        ProjectCostSnapshot.project_id == p.id)).scalar_one_or_none()
    order_info = None
    link = db.execute(
        select(OrderProject).where(OrderProject.project_id == p.id)
    ).scalar_one_or_none()
    if link:
        order = db.get(Order, link.order_id)
        if order and order.user_id == user.id:
            order_info = {
                "id": str(order.id),
                "client_name": order.client_name,
                "contact": order.contact,
                "status": order.status,
                "deadline": order.deadline.isoformat() if order.deadline else None,
                "total_price": float(order.total_price) if order.total_price is not None else None,
                "prepayment": float(order.prepayment) if order.prepayment is not None else None,
                "currency": order.currency,
                "archived": bool(order.archived),
                "is_current": bool(link.is_current),
            }
    return {
        **ser(p, project_extra(db, p)),
        "materials": materials,
        "consumptions": [ser(c) for c in consumptions],
        "expenses": [ser(e) for e in expenses],
        "sessions": [session_ser(db, user, s) for s in sessions],
        "journal": [ser(j) for j in journal],
        "pattern_links": [ser(x) for x in patterns],
        "cost_snapshot": ser(snap) if snap else None,
        "cost": project_cost(db, user.id, p),
        "order": order_info,
    }


@router.patch("/projects/{item_id}")
def patch_project(item_id: str, body: ProjectIn, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    if body.status and body.status != p.status:
        change_status(db, user_id=user.id, project=p, new_status=body.status)
    for k, v in body.model_dump().items():
        if k == "status":
            continue
        if v is not None or k in ("primary_media_id", "planned_deadline", "hourly_rate",
                                  "planned_duration_seconds"):
            if k == "primary_media_id":
                v = uq(v)
            setattr(p, k, v)
    p.version += 1
    db.commit()
    return ser(p, project_extra(db, p))


@router.post("/projects/{item_id}/duplicate")
def duplicate_project_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    new = duplicate_project(db, user_id=user.id, project=p)
    db.commit()
    return ser(new, project_extra(db, new))


@router.post("/projects/{item_id}/materials")
def add_project_material(item_id: str, body: ProjectMaterialIn, db: Session = Depends(get_db),
                         user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pm = ProjectMaterial(
        user_id=user.id, project_id=p.id, material_id=uq(body.material_id),
        batch_id=uq(body.batch_id), cut_id=uq(body.cut_id), temp_name=body.temp_name,
        planned_qty=Decimal(body.planned_qty), unit=body.unit,
        planned_unit_cost=body.planned_unit_cost, comment=body.comment)
    db.add(pm)
    db.flush()
    db.commit()
    return ser(pm)


@router.patch("/projects/{item_id}/materials/{pm_id}")
def patch_project_material(item_id: str, pm_id: str, body: ProjectMaterialIn,
                           db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pm = own(db, ProjectMaterial, user.id, pm_id, "Материал изделия")
    if pm.project_id != p.id:
        raise err("not_found", "Материал изделия не найден", 404)
    for k, v in body.model_dump().items():
        if v is not None or k in ("material_id", "batch_id", "cut_id", "planned_unit_cost"):
            if k in ("material_id", "batch_id", "cut_id"):
                v = uq(v)
            setattr(pm, k, v)
    db.commit()
    return ser(pm)


@router.delete("/projects/{item_id}/materials/{pm_id}")
def delete_project_material(item_id: str, pm_id: str, db: Session = Depends(get_db),
                            user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pm = own(db, ProjectMaterial, user.id, pm_id, "Материал изделия")
    if pm.project_id != p.id:
        raise err("not_found", "Материал изделия не найден", 404)
    for res in db.execute(select(StockReservation).where(
            StockReservation.project_material_id == pm.id,
            StockReservation.status == "active")).scalars().all():
        inv.release_reservation(db, res)
    db.delete(pm)
    db.commit()
    return {"ok": True}


@router.post("/projects/{item_id}/reservations")
def project_reserve(item_id: str, body: ReservationIn, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    material = inv.get_material(db, user.id, uq(body.material_id))
    res = inv.create_reservation(
        db, user_id=user.id, project_id=p.id, material=material, qty=Decimal(body.qty),
        unit=body.unit, batch_id=uq(body.batch_id), cut_id=uq(body.cut_id),
        project_material_id=uq(body.project_material_id))
    db.commit()
    return ser(res)


@router.post("/projects/{item_id}/consumptions")
def create_consumption(item_id: str, body: ConsumptionIn, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    material = inv.get_material(db, user.id, uq(body.material_id))
    cons = inv.consume(
        db, user_id=user.id, project_id=p.id, material=material,
        qty=Decimal(body.actual_qty), unit=body.unit or material.base_unit,
        batch_id=uq(body.batch_id), cut_id=uq(body.cut_id),
        project_material_id=uq(body.project_material_id),
        waste_qty=Decimal(body.waste_qty), idempotency_key=body.idempotency_key)
    db.commit()
    return ser(cons)


@router.get("/projects/{item_id}/consumptions")
def list_consumptions(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    rows = db.execute(select(inv.MaterialConsumption).where(
        inv.MaterialConsumption.project_id == p.id)).scalars().all()
    return [ser(r) for r in rows]


@router.post("/projects/{item_id}/expenses")
def create_expense(item_id: str, body: ExpenseIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    e = ProjectExpense(user_id=user.id, project_id=p.id, name=body.name.strip(),
                       amount=Decimal(body.amount), currency=body.currency, comment=body.comment)
    db.add(e)
    db.commit()
    return ser(e)


@router.delete("/projects/{item_id}/expenses/{exp_id}")
def delete_expense(item_id: str, exp_id: str, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    e = own(db, ProjectExpense, user.id, exp_id, "Расход")
    if e.project_id != p.id:
        raise err("not_found", "Расход не найден", 404)
    db.delete(e)
    db.commit()
    return {"ok": True}


@router.get("/projects/{item_id}/cost")
def get_cost(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    return project_cost(db, user.id, p)


@router.post("/projects/{item_id}/complete")
def complete_ep(item_id: str, body: CompleteIn, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    complete_project(db, user_id=user.id, project=p,
                     consumptions=[c.model_dump() for c in body.consumptions])
    db.commit()
    snap = db.execute(select(ProjectCostSnapshot).where(
        ProjectCostSnapshot.project_id == p.id)).scalar_one_or_none()
    return {"project": ser(p, project_extra(db, p)), "cost_snapshot": ser(snap) if snap else None}


@router.post("/projects/{item_id}/journal")
def create_journal(item_id: str, body: JournalIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    entry = JournalEntry(user_id=user.id, project_id=p.id, text=body.text, kind=body.kind,
                         media_ids=[str(uq(x)) for x in body.media_ids if uq(x)],
                         stage_id=uq(body.stage_id))
    db.add(entry)
    db.commit()
    return ser(entry)


@router.get("/projects/{item_id}/journal")
def list_journal(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    rows = db.execute(select(JournalEntry).where(JournalEntry.project_id == p.id)
                      .order_by(JournalEntry.created_at)).scalars().all()
    return [ser(r) for r in rows]


@router.post("/projects/{item_id}/patterns")
def link_pattern(item_id: str, body: dict, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pattern = own(db, Pattern, user.id, body.get("pattern_id"), "Выкройка")
    link = ProjectPattern(user_id=user.id, project_id=p.id, pattern_id=pattern.id,
                          cost_share=Decimal(str(body["cost_share"])) if body.get("cost_share") is not None else None)
    db.add(link)
    db.commit()
    return ser(link)


# ---------------------------------------------------------------- orders
ORDER_STATUSES = {
    "new", "confirmed", "waiting_materials", "in_work", "ready", "issued", "cancelled",
}


def order_project_links(db: Session, order_id) -> list[OrderProject]:
    return db.execute(select(OrderProject).where(
        OrderProject.order_id == order_id).order_by(
        OrderProject.sort_order, OrderProject.created_at)).scalars().all()


def order_extra(db: Session, user: User, o: Order) -> dict:
    extra: dict = {
        "project_id": None, "current_project_id": None,
        "project_name": None, "project_status": None,
        "project_ids": [], "projects": [],
        "balance_due": None, "planned_cost": None, "actual_cost": None,
        "profit": None, "profit_basis": None, "has_unknown_costs": False,
    }
    if o.total_price is not None:
        extra["balance_due"] = float(money(Decimal(o.total_price) - Decimal(o.prepayment or 0)))
    links = order_project_links(db, o.id)
    planned_total = Decimal(0)
    actual_total = Decimal(0)
    all_snapshot = bool(links)
    for link in links:
        p = db.get(Project, link.project_id)
        if not p or p.user_id != user.id:
            all_snapshot = False
            continue
        cost = project_cost(db, user.id, p)
        snap = db.execute(select(ProjectCostSnapshot).where(
            ProjectCostSnapshot.project_id == p.id)).scalar_one_or_none()
        planned = Decimal(str(cost["planned_total"]))
        actual = Decimal(snap.total_cost) if snap else Decimal(str(cost["actual_total"]))
        planned_total += planned
        actual_total += actual
        if not snap:
            all_snapshot = False
        extra["projects"].append({
            "id": str(p.id), "project_id": str(p.id), "name": p.name, "status": p.status,
            "is_current": bool(link.is_current), "sort_order": link.sort_order,
            "planned_cost": float(money(planned)), "actual_cost": float(money(actual)),
            "has_snapshot": snap is not None,
            "primary_media_url": primary_media_url(db, p.primary_media_id),
        })
        if cost["has_unknown_costs"]:
            extra["has_unknown_costs"] = True
    extra["project_ids"] = [entry["project_id"] for entry in extra["projects"]]
    if extra["projects"]:
        extra["planned_cost"] = float(money(planned_total))
        extra["actual_cost"] = float(money(actual_total))
        current = next((e for e in extra["projects"] if e["is_current"]), extra["projects"][0])
        extra["project_id"] = current["project_id"]
        extra["current_project_id"] = current["project_id"]
        extra["project_name"] = current["name"]
        extra["project_status"] = current["status"]
        if o.total_price is not None:
            basis_total = actual_total if all_snapshot else planned_total
            extra["profit"] = float(money(Decimal(o.total_price) - basis_total))
            extra["profit_basis"] = "snapshot" if all_snapshot else "planned"
    return extra


def validate_order(db: Session, user: User, data: dict, current_id=None) -> dict:
    client = (data.get("client_name") or "").strip()
    if not client:
        raise err("invalid_order", "Укажите имя клиента", 400)
    status = data.get("status") or "new"
    if status not in ORDER_STATUSES:
        raise err("invalid_order_status", f"Неизвестный статус заказа: {status}", 400)
    total = data.get("total_price")
    prepay = data.get("prepayment")
    for value in (total, prepay):
        if value is not None and Decimal(value) < 0:
            raise err("invalid_order_price", "Цена и предоплата не могут быть отрицательными", 400)
    if total is not None and prepay is not None and Decimal(prepay) > Decimal(total):
        raise err("prepayment_exceeds_price", "Предоплата больше цены заказа", 400)
    currency = (data.get("currency") or (user.settings.currency if user.settings else "KZT") or "KZT").upper()
    return {
        "client_name": client,
        "contact": data.get("contact") or "",
        "description": data.get("description") or "",
        "status": status,
        "deadline": data.get("deadline"),
        "total_price": Decimal(total) if total is not None else None,
        "prepayment": Decimal(prepay) if prepay is not None else None,
        "currency": currency[:8],
        "notes": data.get("notes") or "",
    }


def resolve_order_projects(db: Session, user: User, data: dict, current_order_id=None,
                           existing_ids=None, existing_current=None,
                           current_explicit=False) -> tuple[list[uuid.UUID], uuid.UUID | None]:
    """Список изделий заказа: явный project_ids, legacy project_id или существующие связи."""
    if data.get("project_ids") is not None:
        raw_ids = list(data["project_ids"])
    elif data.get("project_id"):
        raw_ids = [data["project_id"]]
    elif existing_ids is not None:
        raw_ids = list(existing_ids)
    else:
        raw_ids = []
    if (data.get("project_id") and data.get("project_ids") is not None
            and str(data["project_id"]) not in [str(x) for x in raw_ids]):
        raw_ids.append(data["project_id"])
    ids: list[uuid.UUID] = []
    for raw in raw_ids:
        pid = uq(raw)
        if pid and pid not in ids:
            ids.append(pid)
    for pid in ids:
        get_project(db, user.id, pid)
        stmt = select(OrderProject).where(OrderProject.project_id == pid)
        if current_order_id:
            stmt = stmt.where(OrderProject.order_id != current_order_id)
        if db.execute(stmt).scalar_one_or_none():
            raise err("order_for_project_exists", "У этого изделия уже есть заказ", 409)
    current = None
    if current_explicit:
        current = uq(data.get("current_project_id"))
    if current is None and existing_current is not None:
        existing_uuid = uq(existing_current)
        if existing_uuid in ids:
            current = existing_uuid
    if current is None and ids:
        current = ids[0]
    if current is not None and current not in ids:
        raise err("invalid_order_current_project",
                  "Текущее изделие должно быть в списке изделий заказа", 400)
    return ids, current


def sync_order_projects(db: Session, user: User, order: Order,
                        ids: list[uuid.UUID], current_id) -> None:
    for link in order_project_links(db, order.id):
        db.delete(link)
    db.flush()
    for idx, pid in enumerate(ids):
        db.add(OrderProject(
            user_id=user.id, order_id=order.id, project_id=pid,
            sort_order=idx, is_current=(pid == current_id)))


@router.get("/orders")
def list_orders(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(Order).where(Order.user_id == user.id)
    if request.query_params.get("archived") == "true":
        stmt = stmt.where(Order.archived.is_(True))
    else:
        stmt = stmt.where(Order.archived.is_(False))
    if request.query_params.get("status"):
        stmt = stmt.where(Order.status == request.query_params["status"])
    q = (request.query_params.get("q") or "").lower()
    rows = db.execute(stmt.order_by(Order.created_at.desc())).scalars().all()
    if q:
        rows = [o for o in rows if q in o.client_name.lower()
                or q in (o.contact or "").lower() or q in (o.description or "").lower()]
    sort = request.query_params.get("sort") or "created_desc"
    if sort == "deadline":
        rows.sort(
            key=lambda o: (
                o.deadline is None,
                inv.aware(o.deadline) if o.deadline is not None else datetime.max.replace(tzinfo=UTC),
            )
        )
    out = [ser(o, order_extra(db, user, o)) for o in rows]
    page, size = page_params(request)
    return paginate(request, out[(page - 1) * size: page * size], len(out))


@router.post("/orders")
def create_order(body: OrderIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    payload = body.model_dump()
    data = validate_order(db, user, payload)
    project_ids, current_id = resolve_order_projects(
        db, user, payload, current_explicit="current_project_id" in payload)
    o = Order(user_id=user.id, archived=bool(body.archived), **data)
    db.add(o)
    db.flush()
    sync_order_projects(db, user, o, project_ids, current_id)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise err("order_for_project_exists", "У этого изделия уже есть заказ", 409)
    return ser(o, order_extra(db, user, o))


@router.get("/orders/{item_id}")
def get_order_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    return ser(o, order_extra(db, user, o))


@router.patch("/orders/{item_id}")
def patch_order(item_id: str, body: OrderPatch, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    updates = body.model_dump(exclude_unset=True)
    merged = {**{c.name: getattr(o, c.name) for c in o.__table__.columns}, **updates}
    data = validate_order(db, user, merged, current_id=o.id)
    links = order_project_links(db, o.id)
    existing_current = next((link.project_id for link in links if link.is_current), None)
    project_ids, current_id = resolve_order_projects(
        db, user, updates, current_order_id=o.id,
        existing_ids=[link.project_id for link in links],
        existing_current=existing_current,
        current_explicit="current_project_id" in updates)
    for k, v in data.items():
        setattr(o, k, v)
    if body.archived is not None:
        o.archived = body.archived
    o.version += 1
    sync_order_projects(db, user, o, project_ids, current_id)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise err("order_for_project_exists", "У этого изделия уже есть заказ", 409)
    return ser(o, order_extra(db, user, o))


@router.post("/orders/{item_id}/current-project")
def set_order_current_project(item_id: str, body: CurrentProjectIn,
                              db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    target = uq(body.project_id)
    links = order_project_links(db, o.id)
    if target not in [link.project_id for link in links]:
        raise err("not_found", "Изделие не связано с заказом", 404)
    for link in links:
        link.is_current = link.project_id == target
    o.version += 1
    db.commit()
    return ser(o, order_extra(db, user, o))


@router.delete("/orders/{item_id}")
def delete_order(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    o.archived = True
    o.version += 1
    db.commit()
    return ser(o, order_extra(db, user, o))


# ---------------------------------------------------------------- timer
def session_ser(db: Session, user: User, s: WorkSession) -> dict:
    secs = elapsed_seconds(s)
    warn_h = user.settings.long_session_warn_hours if user.settings else 8
    cost = labor_cost(s)
    return ser(s, {
        "elapsed_seconds": secs,
        "labor_cost": float(money(cost)) if cost is not None else None,
        "is_long_running": s.status == "running" and secs > warn_h * 3600,
        "project_name": (db.get(Project, s.project_id).name if db.get(Project, s.project_id) else ""),
        "project_media_url": primary_media_url(db, db.get(Project, s.project_id).primary_media_id) if db.get(Project, s.project_id) else None,
    })


@router.get("/work-sessions/active")
def get_active_session(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = active_session(db, user.id)
    return session_ser(db, user, s) if s else None


@router.get("/work-sessions")
def list_sessions(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(WorkSession).where(WorkSession.user_id == user.id)
    if request.query_params.get("project_id"):
        stmt = stmt.where(WorkSession.project_id == uq(request.query_params["project_id"]))
    rows = db.execute(stmt.order_by(WorkSession.created_at.desc())).scalars().all()
    return [session_ser(db, user, s) for s in rows]


@router.post("/work-sessions/start")
def start_session_ep(body: SessionStartIn, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(body.project_id))
    s = start_session(db, user_id=user.id, project=p, stage_id=uq(body.stage_id),
                      hourly_rate=body.hourly_rate, at=body.at if body else None)
    db.commit()
    return session_ser(db, user, s)


@router.post("/work-sessions/manual")
def manual_session_ep(body: SessionManualIn, db: Session = Depends(get_db),
                      user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(body.project_id))
    s = manual_session(db, user_id=user.id, project=p, duration_seconds=int(body.duration_seconds),
                       stage_id=uq(body.stage_id), hourly_rate=body.hourly_rate, comment=body.comment)
    db.commit()
    return session_ser(db, user, s)


def own_session(db, user, sid):
    s = own(db, WorkSession, user.id, sid, "Рабочая сессия")
    return s


@router.post("/work-sessions/{sid}/pause")
def pause_ep(sid: str, body: TimerEventIn | None = None, db: Session = Depends(get_db),
             user: User = Depends(get_current_user)):
    s = pause_session(db, own_session(db, user, sid), at=body.at if body else None)
    db.commit()
    return session_ser(db, user, s)


@router.post("/work-sessions/{sid}/resume")
def resume_ep(sid: str, body: TimerEventIn | None = None, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    s = resume_session(db, own_session(db, user, sid), at=body.at if body else None)
    db.commit()
    return session_ser(db, user, s)


@router.post("/work-sessions/{sid}/complete")
def complete_session_ep(sid: str, body: TimerEventIn | None = None, db: Session = Depends(get_db),
                        user: User = Depends(get_current_user)):
    s = complete_session(db, own_session(db, user, sid), at=body.at if body else None)
    db.commit()
    return session_ser(db, user, s)


@router.post("/work-sessions/{sid}/change-stage")
def change_stage_ep(sid: str, body: StageChangeIn, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    s = change_stage(db, user_id=user.id, session=own_session(db, user, sid), stage_id=uq(body.stage_id))
    db.commit()
    return session_ser(db, user, s)


@router.patch("/work-sessions/{sid}")
def patch_session_ep(sid: str, body: SessionPatch, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    s = own_session(db, user, sid)
    if s.status != "completed":
        raise err("invalid_session_state", "Редактировать можно только завершённые сессии", 409)
    if body.duration_seconds is not None:
        s.duration_seconds = int(body.duration_seconds)
        s.accumulated_seconds = int(body.duration_seconds)
    if body.hourly_rate is not None:
        s.hourly_rate = body.hourly_rate
    if body.comment is not None:
        s.comment = body.comment
    if body.stage_id is not None:
        s.stage_id = uq(body.stage_id)
    s.version += 1
    db.commit()
    return session_ser(db, user, s)


@router.delete("/work-sessions/{sid}")
def delete_session_ep(sid: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = own_session(db, user, sid)
    db.delete(s)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- collections
def collection_extra(db: Session, c: Collection) -> dict:
    items = db.execute(select(CollectionItem).where(CollectionItem.collection_id == c.id)
                       .order_by(CollectionItem.sort_order)).scalars().all()
    thumb_urls = []
    for it in items[:6]:
        url = None
        if it.media_id:
            url = primary_media_url(db, it.media_id)
        elif it.kind == "material" and it.ref_id:
            m = db.get(Material, it.ref_id)
            url = primary_media_url(db, m.primary_media_id) if m else None
        elif it.kind == "project" and it.ref_id:
            p = db.get(Project, it.ref_id)
            url = primary_media_url(db, p.primary_media_id) if p else None
        elif it.kind == "pattern" and it.ref_id:
            pat = db.get(Pattern, it.ref_id)
            url = primary_media_url(db, pat.primary_media_id) if pat else None
        if url:
            thumb_urls.append(url)
    return {"items_count": len(items), "thumb_urls": thumb_urls,
            "cover_url": primary_media_url(db, c.cover_media_id) or (thumb_urls[0] if thumb_urls else None)}


@router.get("/collections")
def list_collections(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(select(Collection).where(
        Collection.user_id == user.id, ~Collection.archived).order_by(Collection.created_at.desc())).scalars().all()
    return [ser(c, collection_extra(db, c)) for c in rows]


@router.post("/collections")
def create_collection(body: CollectionIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = Collection(user_id=user.id, name=body.name.strip(), description=body.description,
                   tags=body.tags, cover_media_id=uq(body.cover_media_id))
    db.add(c)
    db.commit()
    return ser(c, collection_extra(db, c))


@router.get("/collections/{item_id}")
def get_collection(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    items = db.execute(select(CollectionItem).where(CollectionItem.collection_id == c.id)
                       .order_by(CollectionItem.sort_order)).scalars().all()
    out_items = []
    for it in items:
        extra = {"thumb_url": None, "ref_name": it.title}
        if it.media_id:
            extra["thumb_url"] = primary_media_url(db, it.media_id)
        elif it.ref_id:
            obj = None
            if it.kind == "material":
                obj = db.get(Material, it.ref_id)
            elif it.kind == "project":
                obj = db.get(Project, it.ref_id)
            elif it.kind == "pattern":
                obj = db.get(Pattern, it.ref_id)
            if obj:
                extra["ref_name"] = getattr(obj, "name", it.title)
                extra["thumb_url"] = primary_media_url(db, getattr(obj, "primary_media_id", None))
        out_items.append(ser(it, extra))
    return {**ser(c, collection_extra(db, c)), "items": out_items}


@router.patch("/collections/{item_id}")
def patch_collection(item_id: str, body: CollectionIn, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    c.name = body.name.strip() or c.name
    c.description = body.description
    c.tags = body.tags
    if body.cover_media_id is not None:
        c.cover_media_id = uq(body.cover_media_id)
    c.version += 1
    db.commit()
    return ser(c, collection_extra(db, c))


@router.delete("/collections/{item_id}")
def delete_collection(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    c.archived = True
    c.version += 1
    db.commit()
    return {"ok": True}


@router.post("/collections/{item_id}/items")
def add_collection_item(item_id: str, body: CollectionItemIn, db: Session = Depends(get_db),
                        user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    max_order = db.execute(select(func.coalesce(func.max(CollectionItem.sort_order), -1)).where(
        CollectionItem.collection_id == c.id)).scalar_one()
    it = CollectionItem(user_id=user.id, collection_id=c.id, kind=body.kind, ref_id=uq(body.ref_id),
                        media_id=uq(body.media_id), url=body.url, title=body.title, text=body.text,
                        sort_order=body.sort_order if body.sort_order is not None else int(max_order) + 1)
    db.add(it)
    db.commit()
    return ser(it)


@router.patch("/collections/{item_id}/reorder")
def reorder_items(item_id: str, body: ReorderIn, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    for idx, iid in enumerate(body.item_ids):
        it = own(db, CollectionItem, user.id, iid, "Элемент")
        if it.collection_id == c.id:
            it.sort_order = idx
    db.commit()
    return get_collection(item_id, db, user)


@router.delete("/collections/{item_id}/items/{it_id}")
def delete_collection_item(item_id: str, it_id: str, db: Session = Depends(get_db),
                           user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    it = own(db, CollectionItem, user.id, it_id, "Элемент")
    if it.collection_id != c.id:
        raise err("not_found", "Элемент не найден", 404)
    db.delete(it)
    db.commit()
    return {"ok": True}


@router.post("/collections/{item_id}/to-project")
def collection_to_project(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    p = Project(user_id=user.id, name=c.name, description=c.description, tags=list(c.tags or []),
                primary_media_id=c.cover_media_id, status="idea",
                hourly_rate=user.settings.hourly_rate if user.settings else None)
    db.add(p)
    db.flush()
    for it in db.execute(select(CollectionItem).where(CollectionItem.collection_id == c.id)).scalars().all():
        if it.kind == "material" and it.ref_id:
            db.add(ProjectMaterial(user_id=user.id, project_id=p.id, material_id=it.ref_id,
                                   planned_qty=Decimal(0),
                                   unit=(db.get(Material, it.ref_id).base_unit if db.get(Material, it.ref_id) else "m")))
        if it.kind in ("link", "note"):
            db.add(JournalEntry(user_id=user.id, project_id=p.id, kind="note",
                                text=it.text or it.url, media_ids=[]))
        if it.media_id:
            db.add(JournalEntry(user_id=user.id, project_id=p.id, kind="photo",
                                text=it.title, media_ids=[str(it.media_id)]))
    db.commit()
    return ser(p, project_extra(db, p))


# ---------------------------------------------------------------- patterns
@router.get("/patterns")
def list_patterns(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(Pattern).where(Pattern.user_id == user.id, ~Pattern.archived)
    if request.query_params.get("project_type"):
        stmt = stmt.where(Pattern.project_type == request.query_params["project_type"])
    rows = db.execute(stmt).scalars().all()
    return [ser(p, {"primary_media_url": primary_media_url(db, p.primary_media_id)}) for p in rows]


@router.post("/patterns")
def create_pattern(body: PatternIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = body.model_dump()
    data["primary_media_id"] = uq(data.get("primary_media_id"))
    pat = Pattern(user_id=user.id, **data)
    db.add(pat)
    db.commit()
    return ser(pat)


@router.patch("/patterns/{item_id}")
def patch_pattern(item_id: str, body: PatternIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    pat = own(db, Pattern, user.id, item_id, "Выкройка")
    for k, v in body.model_dump().items():
        if v is not None or k in ("primary_media_id", "purchase_cost", "recommended_width_mm"):
            if k == "primary_media_id":
                v = uq(v)
            setattr(pat, k, v)
    pat.version += 1
    db.commit()
    return ser(pat)


@router.delete("/patterns/{item_id}")
def delete_pattern(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    pat = own(db, Pattern, user.id, item_id, "Выкройка")
    pat.archived = True
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- media
@router.post("/media/upload")
async def upload_media(file: UploadFile = File(...), owner_type: str | None = None,
                       owner_id: str | None = None,
                       db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = await file.read()
    asset = process_upload(user.id, data, file.filename or "upload",
                           owner_type=owner_type, owner_id=uq(owner_id))
    db.add(asset)
    db.flush()
    primary_model = {"material": Material, "project": Project, "pattern": Pattern,
                     "collection": Collection}.get(owner_type or "")
    if primary_model and owner_id:
        obj = db.get(primary_model, uq(owner_id))
        if obj and getattr(obj, "user_id", None) == user.id and not getattr(obj, "primary_media_id", None):
            obj.primary_media_id = asset.id
    db.commit()
    return ser(asset, {"url": f"/api/v1/media/{asset.id}/content?variant=thumb"})


@router.get("/media")
def list_media(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(MediaAsset).where(MediaAsset.user_id == user.id)
    if request.query_params.get("owner_type"):
        stmt = stmt.where(MediaAsset.owner_type == request.query_params["owner_type"])
    if request.query_params.get("owner_id"):
        stmt = stmt.where(MediaAsset.owner_id == uq(request.query_params["owner_id"]))
    rows = db.execute(stmt.order_by(MediaAsset.created_at.desc())).scalars().all()
    return [ser(r, {"url": f"/api/v1/media/{r.id}/content?variant=thumb"}) for r in rows]


@router.get("/media/{item_id}/content")
def media_content(item_id: str, request: Request, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    asset = own(db, MediaAsset, user.id, item_id, "Файл")
    variant = request.query_params.get("variant", "full")
    path = media_path(user.id, asset, variant)
    if not path.exists():
        raise err("not_found", "Файл не найден на диске", 404)
    return FileResponse(path, media_type=asset.mime)


@router.delete("/media/{item_id}")
def delete_media(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    asset = own(db, MediaAsset, user.id, item_id, "Файл")
    for name in (asset.filename, asset.thumb_filename):
        if name:
            p = get_settings().media_dir / str(user.id) / name
            if p.exists():
                p.unlink()
    db.delete(asset)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- shopping
def deficit_items(db: Session, user: User) -> list[dict]:
    by_material: dict[str, dict] = {}
    by_temp: dict[str, dict] = {}
    projects = db.execute(select(Project).where(
        Project.user_id == user.id,
        Project.status.notin_(["completed", "cancelled", "archived"]))).scalars().all()
    for p in projects:
        planned_by_mat: dict[uuid.UUID, tuple[Decimal, str]] = {}
        for pm in db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == p.id)).scalars().all():
            qty = Decimal(pm.planned_qty or 0)
            if qty <= 0:
                continue
            if pm.material_id:
                cur_qty, cur_unit = planned_by_mat.get(pm.material_id, (Decimal(0), pm.unit))
                planned_by_mat[pm.material_id] = (cur_qty + qty, cur_unit)
            elif pm.temp_name:
                key = pm.temp_name.strip().lower()
                entry = by_temp.setdefault(key, {
                    "auto_key": f"deficit:temp:{key}", "name": pm.temp_name,
                    "material_id": None, "qty": Decimal(0), "unit": pm.unit,
                    "material_type": "fabric" if pm.unit == "m" else "accessory",
                    "width_mm": None, "projects": [], "project_id": str(p.id)})
                entry["qty"] += qty
                entry["_free"] = Decimal(0)
                if p.name not in entry["projects"]:
                    entry["projects"].append(p.name)
        for mat_id, (planned, unit) in planned_by_mat.items():
            reserved = db.execute(select(func.coalesce(func.sum(StockReservation.qty), 0)).where(
                StockReservation.project_id == p.id,
                StockReservation.material_id == mat_id,
                StockReservation.status == "active")).scalar_one() or 0
            consumed = db.execute(
                select(func.coalesce(func.sum(inv.MaterialConsumption.actual_qty), 0)).where(
                    inv.MaterialConsumption.project_id == p.id,
                    inv.MaterialConsumption.material_id == mat_id)
            ).scalar_one() or 0
            uncovered = planned - Decimal(reserved) - Decimal(consumed)
            if uncovered <= 0:
                continue
            free = inv.free_stock(db, user.id, mat_id)
            entry = by_material.setdefault(str(mat_id), {
                "auto_key": f"deficit:material:{mat_id}", "name": "",
                "material_id": str(mat_id), "qty": Decimal(0),
                "unit": unit, "material_type": "fabric", "width_mm": None,
                "projects": [], "project_id": str(p.id)})
            m = db.get(Material, mat_id)
            entry["name"] = m.name if m else "Материал"
            entry["unit"] = m.base_unit if m else unit
            entry["material_type"] = m.material_type if m else "fabric"
            entry["width_mm"] = m.width_mm if m else None
            entry["qty"] += uncovered
            entry["_free"] = Decimal(free)
            if p.name not in entry["projects"]:
                entry["projects"].append(p.name)
    out = []
    for e in list(by_material.values()) + list(by_temp.values()):
        need = e["qty"] - e.pop("_free")
        if need > 0:
            e["qty"] = float(need)
            e["source"] = "deficit"
            out.append(e)
    return out


@router.get("/shopping")
def list_shopping(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(select(ShoppingItem).where(ShoppingItem.user_id == user.id)).scalars().all()
    manual = [ser(r, {"source": "manual"}) for r in rows]
    return {"items": manual, "deficit": deficit_items(db, user)}


@router.post("/shopping")
def create_shopping(body: ShoppingIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    item = ShoppingItem(user_id=user.id, name=body.name.strip(), material_id=uq(body.material_id),
                        project_id=uq(body.project_id), qty=body.qty, unit=body.unit,
                        estimated_cost=body.estimated_cost, store=body.store, url=body.url)
    db.add(item)
    db.commit()
    return ser(item)


@router.patch("/shopping/{item_id}")
def patch_shopping(item_id: str, body: ShoppingIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    item = own(db, ShoppingItem, user.id, item_id, "Позиция")
    for k, v in body.model_dump().items():
        if v is not None:
            if k in ("material_id", "project_id"):
                v = uq(v)
            setattr(item, k, v)
    item.name = body.name or item.name
    item.version += 1
    db.commit()
    return ser(item)


@router.delete("/shopping/{item_id}")
def delete_shopping(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    item = own(db, ShoppingItem, user.id, item_id, "Позиция")
    db.delete(item)
    db.commit()
    return {"ok": True}


def do_purchase(db: Session, user: User, body: PurchaseIn, shopping_item=None):
    material = None
    if body.material_id:
        material = inv.get_material(db, user.id, uq(body.material_id))
    else:
        name = (body.name or (shopping_item.name if shopping_item else "")).strip()
        if not name:
            raise err("invalid_purchase", "Укажите название материала")
        material = db.execute(select(Material).where(
            Material.user_id == user.id, Material.name == name)).scalar_one_or_none()
        if not material:
            material = Material(user_id=user.id, name=name, material_type=body.material_type,
                                base_unit=body.unit, category_id=uq(body.category_id),
                                width_mm=body.width_mm)
            db.add(material)
            db.flush()
        target_name = material.name.strip().lower()
        active_projects = db.execute(select(Project).where(
            Project.user_id == user.id,
            Project.status.notin_(["completed", "cancelled", "archived"]))).scalars().all()
        for p in active_projects:
            temp_rows = db.execute(select(ProjectMaterial).where(
                ProjectMaterial.project_id == p.id,
                ProjectMaterial.material_id.is_(None))).scalars().all()
            for pm in temp_rows:
                if (pm.temp_name or "").strip().lower() == target_name:
                    pm.material_id = material.id
                    if pm.planned_unit_cost is None and body.unit_cost is not None:
                        pm.planned_unit_cost = body.unit_cost
        db.flush()
    cuts = []
    if material.material_type == "fabric" and body.unit == "m" and body.width_mm:
        cuts = [{"length_mm": int(Decimal(body.qty) * 1000), "width_mm": body.width_mm}]
    batch = inv.receive_batch(db, user_id=user.id, material=material, qty=Decimal(body.qty),
                              unit=body.unit, unit_cost=body.unit_cost, cuts=cuts)
    if body.project_id and body.reserve_for_project:
        proj_id = uq(body.project_id)
        pm = db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == proj_id,
            ProjectMaterial.material_id == material.id)).scalars().first()
        inv.create_reservation(db, user_id=user.id, project_id=proj_id,
                               material=material, qty=Decimal(body.qty), unit=body.unit,
                               batch_id=batch.id,
                               project_material_id=pm.id if pm else None)
    if shopping_item:
        shopping_item.status = "purchased"
        shopping_item.version += 1
    db.flush()
    return material, batch


@router.post("/shopping/{item_id}/purchase")
def purchase_item(item_id: str, body: PurchaseIn, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    item = own(db, ShoppingItem, user.id, item_id, "Позиция")
    material, batch = do_purchase(db, user, body, shopping_item=item)
    db.commit()
    return {"material": ser(material), "batch": ser(batch), "shopping_item": ser(item)}


@router.post("/shopping/purchase-deficit")
def purchase_deficit(body: PurchaseIn, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    material, batch = do_purchase(db, user, body)
    db.commit()
    return {"material": ser(material), "batch": ser(batch)}


# ---------------------------------------------------------------- analytics
@router.get("/analytics")
def analytics(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    period = request.query_params.get("period", "all")
    now = datetime.now(UTC)
    start = None
    if period == "month":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "quarter":
        start = now.replace(month=((now.month - 1) // 3) * 3 + 1, day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "year":
        start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "custom" and request.query_params.get("from"):
        start = datetime.fromisoformat(request.query_params["from"]).replace(tzinfo=UTC)
    end = None
    if period == "custom" and request.query_params.get("to"):
        end = datetime.fromisoformat(request.query_params["to"]).replace(tzinfo=UTC)
    def in_period(dt):
        if not dt:
            return start is None and end is None
        aware_dt = inv.aware(dt)
        return (start is None or aware_dt >= start) and (end is None or aware_dt <= end)

    materials = db.execute(select(Material).where(Material.user_id == user.id, ~Material.archived)).scalars().all()
    inventory_value = Decimal(0)
    reserved_value = Decimal(0)
    fabric_metres = Decimal(0)
    by_category: dict[str, int] = defaultdict(int)
    stale_days = int(request.query_params.get("stale_days", 180))
    stale = []
    for m in materials:
        cat = db.get(Category, m.category_id) if m.category_id else None
        by_category[cat.name if cat else "Без категории"] += 1
        for b in db.execute(select(MaterialBatch).where(MaterialBatch.material_id == m.id)).scalars().all():
            qty = inv.actual_stock(db, user.id, m.id, b.id)
            if b.unit_cost is not None and qty > 0:
                inventory_value += qty * Decimal(b.unit_cost)
        res_qty = inv.reserved_stock(db, user.id, m.id)
        # стоимость резерва — по последней известной цене партии
        last_cost = next((Decimal(b.unit_cost) for b in db.execute(
            select(MaterialBatch).where(MaterialBatch.material_id == m.id).order_by(
                MaterialBatch.purchased_at.desc())).scalars().all() if b.unit_cost is not None), None)
        if last_cost is not None:
            reserved_value += res_qty * last_cost
        if m.base_unit == "m":
            fabric_metres += inv.actual_stock(db, user.id, m.id)
        last_use = db.execute(select(func.max(StockMovement.created_at)).where(
            StockMovement.material_id == m.id)).scalar_one()
        ref = inv.aware(last_use) or inv.aware(m.created_at)
        if inv.actual_stock(db, user.id, m.id) > 0 and ref and (now - ref).days > stale_days:
            stale.append({**ser(m), "primary_media_url": primary_media_url(db, m.primary_media_id),
                          "days_unused": (now - ref).days})
    projects = db.execute(select(Project).where(Project.user_id == user.id)).scalars().all()
    completed = [p for p in projects if p.status == "completed"]
    snaps = db.execute(select(ProjectCostSnapshot).where(ProjectCostSnapshot.user_id == user.id)).scalars().all()
    avg_cost = (sum(Decimal(s.total_cost) for s in snaps) / len(snaps)) if snaps else None
    sessions = [s for s in db.execute(select(WorkSession).where(WorkSession.user_id == user.id)).scalars().all()
                if in_period(s.created_at)]
    total_seconds = sum(elapsed_seconds(s) for s in sessions)
    by_stage: dict[str, int] = defaultdict(int)
    for s in sessions:
        by_stage[s.stage_name or "Без этапа"] += elapsed_seconds(s)
    receipts = [mv for mv in db.execute(select(StockMovement).where(
        StockMovement.user_id == user.id, StockMovement.type == "receipt")).scalars().all()
        if in_period(mv.created_at)]
    purchases_by_month: dict[str, float] = defaultdict(float)
    consumed_value = Decimal(0)
    for mv in receipts:
        if mv.unit_cost_snapshot is not None:
            key = inv.aware(mv.created_at).strftime("%Y-%m")
            purchases_by_month[key] += float(Decimal(mv.qty) * Decimal(mv.unit_cost_snapshot))
    for mv in db.execute(select(StockMovement).where(
            StockMovement.user_id == user.id, StockMovement.type == "consumption")).scalars().all():
        if in_period(mv.created_at) and mv.unit_cost_snapshot is not None:
            consumed_value += Decimal(mv.qty) * Decimal(mv.unit_cost_snapshot)
    labor_value = sum((Decimal(elapsed_seconds(s)) / Decimal(3600) * Decimal(s.hourly_rate)
                       for s in sessions if s.hourly_rate is not None), Decimal(0))
    active_order_statuses = ("new", "confirmed", "waiting_materials", "in_work", "ready")
    non_archived_orders = db.execute(
        select(Order).where(Order.user_id == user.id, ~Order.archived)
    ).scalars().all()
    non_cancelled_orders = [o for o in non_archived_orders if o.status != "cancelled"]
    active_orders = [o for o in non_archived_orders if o.status in active_order_statuses]
    overdue_orders = [
        o for o in active_orders
        if o.deadline is not None
        and inv.aware(o.deadline).replace(hour=23, minute=59, second=59) < now
    ]
    orders_balance_due = sum(
        (
            max(Decimal(0), Decimal(o.total_price) - Decimal(o.prepayment or 0))
            for o in non_cancelled_orders
            if o.total_price is not None
        ),
        Decimal(0),
    )
    period_orders = [o for o in non_cancelled_orders if in_period(o.created_at)]
    orders_issued = sum(1 for o in period_orders if o.status == "issued")
    orders_revenue = sum(
        (Decimal(o.total_price) for o in period_orders if o.total_price is not None),
        Decimal(0),
    )
    orders_paid = sum(
        (Decimal(o.prepayment) for o in period_orders if o.prepayment is not None),
        Decimal(0),
    )
    orders_profit = Decimal(0)
    orders_has_profit = False
    for o in period_orders:
        ex = order_extra(db, user, o)
        if ex["profit"] is not None:
            orders_profit += Decimal(str(ex["profit"]))
            orders_has_profit = True
    return {
        "currency": user.settings.currency if user.settings else "KZT",
        "inventory_value": float(money(inventory_value)),
        "reserved_value": float(money(reserved_value)),
        "fabric_metres": float(fabric_metres),
        "materials_total": len(materials),
        "by_category": dict(by_category),
        "active_projects": sum(1 for p in projects if p.status in ("in_progress", "planned", "waiting_materials", "paused")),
        "completed_projects": len(completed),
        "avg_project_cost": float(money(avg_cost)) if avg_cost is not None else None,
        "total_work_seconds": total_seconds,
        "avg_project_seconds": int(total_seconds / len(completed)) if completed else 0,
        "by_stage": dict(by_stage),
        "purchases_by_month": dict(sorted(purchases_by_month.items())),
        "consumed_material_value": float(money(consumed_value)),
        "labor_value": float(money(labor_value)),
        "stale_materials": stale,
        "orders": {
            "total": len(non_cancelled_orders),
            "active": len(active_orders),
            "overdue": len(overdue_orders),
            "issued": orders_issued,
            "revenue": float(money(orders_revenue)),
            "paid": float(money(orders_paid)),
            "balance_due": float(money(orders_balance_due)),
            "profit": float(money(orders_profit)) if orders_has_profit else None,
        },
    }


# ---------------------------------------------------------------- CSV export
def _csv_response(rows: list[list], filename: str) -> Response:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerows(rows)
    # utf-8-sig: Excel корректно открывает кириллицу
    return Response(content=buf.getvalue().encode("utf-8-sig"), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.get("/export/materials.csv")
def export_materials_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Название", "Тип", "Единица", "Фактический остаток", "Резерв", "Свободно",
             "Цена за единицу", "Категория", "Архив"]]
    for m in db.execute(select(Material).where(Material.user_id == user.id)).scalars().all():
        extra = material_extra(db, m)
        cat = db.get(Category, m.category_id) if m.category_id else None
        rows.append([m.name, m.material_type, m.base_unit, extra["actual_qty"],
                     extra["reserved_qty"], extra["free_qty"], extra["unit_cost"] or "",
                     cat.name if cat else "", "да" if m.archived else "нет"])
    return _csv_response(rows, "materials.csv")


@router.get("/export/stock-movements.csv")
def export_movements_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Дата", "Операция", "Материал", "Количество", "Единица", "Цена за единицу",
             "Изделие", "Комментарий"]]
    for mv in db.execute(select(StockMovement).where(StockMovement.user_id == user.id)
                         .order_by(StockMovement.created_at)).scalars().all():
        material = db.get(Material, mv.material_id)
        project = db.get(Project, mv.project_id) if mv.project_id else None
        rows.append([mv.created_at.isoformat() if mv.created_at else "", mv.type,
                     material.name if material else "", float(mv.qty), mv.unit,
                     float(mv.unit_cost_snapshot) if mv.unit_cost_snapshot is not None else "",
                     project.name if project else "", mv.comment])
    return _csv_response(rows, "stock-movements.csv")


@router.get("/export/projects.csv")
def export_projects_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Название", "Тип", "Статус", "Создано", "Завершено", "Рабочее время, сек",
             "Фактическая себестоимость"]]
    for p in db.execute(select(Project).where(Project.user_id == user.id)
                        .order_by(Project.created_at)).scalars().all():
        cost = project_cost(db, user.id, p)
        rows.append([p.name, p.project_type, p.status,
                     p.created_at.isoformat() if p.created_at else "",
                     p.completed_at.isoformat() if p.completed_at else "",
                     cost["actual_duration_seconds"], cost["actual_total"]])
    return _csv_response(rows, "projects.csv")


@router.post("/media/reorder")
def reorder_media(body: dict, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    for idx, mid in enumerate(body.get("ids") or []):
        asset = own(db, MediaAsset, user.id, mid, "Файл")
        asset.sort_order = idx
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- backup
BACKUP_TABLES = [
    UserSettings, Category, StorageLocation, Tag, MediaAsset, Material, MaterialBatch,
    FabricCut, Project, ProjectMaterial, StockMovement, StockReservation, WorkStage,
    WorkSession, ProjectExpense, MaterialConsumption, ProjectCostSnapshot, Collection,
    CollectionItem, Pattern, ProjectPattern, JournalEntry, ShoppingItem,
]


def dump_row(row) -> dict:
    out = {}
    for col in row.__table__.columns:
        v = getattr(row, col.name)
        out[col.name] = str(v) if isinstance(v, (uuid.UUID, datetime)) else (
            float(v) if isinstance(v, Decimal) else v)
    return out


@router.get("/backup/export")
def backup_export(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = {"format": "swatch-backup-v1", "exported_at": datetime.now(UTC).isoformat(),
            "currency": user.settings.currency if user.settings else "KZT", "tables": {}}
    checksum_src = io.BytesIO()
    media_dir = get_settings().media_dir / str(user.id)
    with zipfile.ZipFile(checksum_src, "w", zipfile.ZIP_DEFLATED) as zf:
        for model in BACKUP_TABLES:
            rows = db.execute(select(model).where(model.user_id == user.id)).scalars().all()
            data["tables"][model.__tablename__] = [dump_row(r) for r in rows]
        zf.writestr("backup.json", json.dumps(data, ensure_ascii=False, indent=1))
        if media_dir.exists():
            for f in media_dir.iterdir():
                if f.is_file():
                    zf.write(f, f"media/{f.name}")
        payload = checksum_src.getvalue()
    digest = hashlib.sha256(payload).hexdigest()
    return Response(content=payload, media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="swatch-backup.zip"',
        "X-Checksum-Sha256": digest})


@router.post("/backup/import")
async def backup_import(request: Request, db: Session = Depends(get_db),
                        user: User = Depends(get_current_user)):
    raw = await request.body()
    try:
        import zipfile as _zf
        if raw[:2] == b"PK":
            zf = _zf.ZipFile(io.BytesIO(raw))
            payload = json.loads(zf.read("backup.json"))
            for name in zf.namelist():
                if name.startswith("media/"):
                    dest = get_settings().media_dir / str(user.id) / Path(name).name
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_bytes(zf.read(name))
        else:
            payload = json.loads(raw)
    except Exception as exc:
        raise err("invalid_backup", f"Некорректная резервная копия: {exc}")
    if payload.get("format") != "swatch-backup-v1":
        raise err("invalid_backup", "Неподдерживаемый формат резервной копии")
    imported = {}
    tables = {m.__tablename__: m for m in BACKUP_TABLES}
    for table_name, rows in (payload.get("tables") or {}).items():
        model = tables.get(table_name)
        if not model:
            continue
        count = 0
        for row in rows:
            row_id = uq(row.get("id"))
            if not row_id or db.get(model, row_id):
                continue
            values = {}
            for col in model.__table__.columns:
                if col.name not in row or col.name == "id":
                    continue
                v = row[col.name]
                if isinstance(col.type, type(model.__table__.columns[0].type)) and False:
                    pass
                # UUID/datetime coercion by column type name
                tname = type(col.type).__name__
                if v is not None and ("UUID" in tname or col.name.endswith("_id")):
                    try:
                        v = uq(v)
                    except Exception:
                        v = None
                elif v is not None and "DateTime" in tname and isinstance(v, str):
                    v = datetime.fromisoformat(v)
                elif v is not None and "Numeric" in tname:
                    v = Decimal(str(v))
                values[col.name] = v
            obj = model(id=row_id, user_id=user.id, **values)
            db.add(obj)
            count += 1
        imported[table_name] = count
    db.commit()
    return {"imported": imported}
