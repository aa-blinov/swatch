import csv
import hashlib
import io
import json
import logging
import os
import re
import shutil
import tempfile
import time
import uuid
import zipfile
import zlib
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from functools import partial
from pathlib import Path
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, RedirectResponse, Response, StreamingResponse
from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.deps import find_login, get_current_user, require_cookie_session, verify_csrf
from app.api.schemas import (
    AdjustmentIn,
    BatchIn,
    BatchPatch,
    ChangePasswordIn,
    ClientIn,
    ClientPatch,
    ClientResolveIn,
    CollectionIn,
    CollectionItemIn,
    CollectionItemMoveIn,
    CollectionItemPatch,
    CollectionItemsMoveIn,
    CompleteIn,
    ConsumptionIn,
    CurrentProjectIn,
    CutIn,
    CutPatch,
    DeleteAccountIn,
    DemoSeedIn,
    ExpenseIn,
    ExpensePatch,
    JournalIn,
    JournalPatch,
    LoginIn,
    MaterialIn,
    McpTokenCreateIn,
    NameIn,
    OrderIn,
    OrderPatch,
    OrderPaymentIn,
    OrderVisitIn,
    PasswordResetConfirmIn,
    PasswordResetRequestIn,
    PatternIn,
    PatternToProjectIn,
    PaymentMethodIn,
    PieceworkPayIn,
    PinterestLinkCreateIn,
    PinterestLinkPatchIn,
    PinterestOAuthStartIn,
    PinterestPublicLinkCreateIn,
    PinterestSyncAllIn,
    PinterestSyncIn,
    ProjectIn,
    ProjectMaterialIn,
    ProjectPatch,
    ProjectPatternSharePatch,
    PurchaseIn,
    QuickMaterialIn,
    RegisterIn,
    ReorderIn,
    ReservationIn,
    SessionManualIn,
    SessionPatch,
    SessionStartIn,
    SettingsPatch,
    ShoppingIn,
    StaffIn,
    StaffPatch,
    StageChangeIn,
    TestEmailIn,
    TimerEventIn,
    WorkStagePatch,
)
from app.core.config import get_settings
from app.core.errors import ApiError, err
from app.core.ratelimit import allow_login, client_ip, forgive, limit, login_ok
from app.core.security import (
    hash_password,
    needs_rehash,
    new_token,
    token_hash,
    verify_password,
)
from app.core.staff import StaffRoute
from app.database.models import (
    Base,
    Category,
    Client,
    Collection,
    CollectionItem,
    FabricCut,
    JournalEntry,
    Material,
    MaterialBatch,
    MaterialConsumption,
    McpToken,
    MediaAsset,
    Order,
    OrderPayment,
    OrderProject,
    OrderVisit,
    PasswordResetToken,
    Pattern,
    PinterestBoardLink,
    PinterestConnection,
    PinterestOAuthState,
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
    UserSession,
    UserSettings,
    WorkSession,
    WorkStage,
)
from app.database.seed import seed_user_defaults
from app.database.session import get_db
from app.services import inventory as inv
from app.services.costing import money, project_cost, projects_cost_bulk
from app.services.demo import clear_demo_data, create_demo_data
from app.services.emailer import send_email
from app.services.media import check_quota, media_path, media_used, process_upload, thumb_name_for
from app.services.orders import (
    add_payment,
    backfill_payments,
    balance_due,
    contact_matches,
    is_overdue,
    mark_started,
    next_number,
    piecework_due,
    refund_all,
    sync_piecework,
    sync_status,
)
from app.services.pinterest import (
    append_query,
    build_authorize_url,
    delete_board_links,
    exchange_code_for_tokens,
    fetch_boards,
    fetch_public_board_pins,
    fetch_user_account,
    get_valid_access_token,
    is_allowed_pinterest_or_pinit_url,
    is_allowed_pinterest_url,
    is_public_board_link,
    resolve_public_board_url,
    resolve_redirect_uri,
    sanitize_return_to,
    sync_board_link,
    sync_public_board_link,
)
from app.services.pinterest import is_configured as pinterest_is_configured
from app.services.pinterest_worker import (
    auto_sync_allowed,
    enqueue_board_sync,
    enqueue_boards_sync,
    get_link_lock,
    is_link_syncing,
    is_worker_running,
)
from app.services.projects import (
    STATUS_NAMES,
    change_status,
    complete_project,
    duplicate_project,
    get_project,
    refresh_cost_snapshot_if_completed,
    release_surplus,
    scale_plan,
)
from app.services.timer import (
    active_session,
    change_stage,
    check_worked_at,
    complete_session,
    elapsed_seconds,
    labor_cost,
    manual_session,
    pause_session,
    resume_session,
    start_session,
)

logger = logging.getLogger("swatch")
router = APIRouter(dependencies=[Depends(verify_csrf)], route_class=StaffRoute)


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
            v = inv.aware(v).isoformat()  # SQLite теряет пояс, браузер принял бы UTC за местное время
        out[col.name] = v
    if extra:
        out.update(extra)
    return out


def own(db: Session, model, user_id, item_id, label="Запись"):
    obj = db.get(model, uq(item_id))
    if not obj or getattr(obj, "user_id", None) != user_id:
        raise err("not_found", f"Не найдено: {label.lower()}", 404)
    return obj


def query_number(request: Request, name: str, default=None, kind=int):
    """Число из адресной строки. Мусор и бесконечность считаем неуказанными: список полезнее ошибки."""
    try:
        value = float((request.query_params.get(name) or "").replace(" ", "").replace(",", "."))
        return kind(value) if abs(value) < 1e9 else default
    except ValueError:
        return default


def paginate(request: Request, items: list, total: int) -> dict:
    page = query_number(request, "page", 1)
    size = query_number(request, "page_size", 50)
    return {"items": items, "total": total, "page": page, "page_size": size}


def page_params(request: Request) -> tuple[int, int]:
    return (max(1, query_number(request, "page", 1)), min(200, max(1, query_number(request, "page_size", 50))))


def primary_media_url(db: Session, media_id) -> str | None:
    if not media_id:
        return None
    asset = db.get(MediaAsset, media_id)
    if not asset or asset.archived:
        return None
    return f"/api/v1/media/{media_id}/content?v=2&variant=thumb"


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


def _normalize_email(raw: str | None) -> str | None:
    if raw is None:
        return None
    val = raw.strip().lower()
    if not val:
        return None
    if "@" not in val or "." not in val.split("@")[-1]:
        raise err("invalid_email", "Некорректный адрес электронной почты")
    return val


@router.get("/auth/state")
def auth_state(db: Session = Depends(get_db)):
    settings = get_settings()
    has_user = db.execute(select(User.id).limit(1)).scalar_one_or_none() is not None
    return {
        "needs_setup": not has_user,
        "allow_registration": settings.allow_registration,
        "password_reset_enabled": bool(settings.smtp_enabled and settings.smtp_host),
    }


@router.post("/auth/bootstrap")
def bootstrap(body: LoginIn, response: Response, db: Session = Depends(get_db)):
    if db.execute(select(func.count(User.id))).scalar_one() > 0:
        raise err("bootstrap_disabled", "Владелец уже создан", 409)
    if len(body.password) < 8:
        raise err("weak_password", "Пароль должен содержать не менее 8 символов")
    email = _normalize_email(body.email)
    user = User(username=body.username.strip(), email=email, password_hash=hash_password(body.password))
    db.add(user)
    db.flush()
    seed_user_defaults(db, user.id)
    db.commit()
    issue_session(db, response, user)
    db.commit()
    return {"username": user.username, "email": user.email, "needs_setup": False}


@router.post("/auth/register")
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.allow_registration:
        raise err("registration_disabled", "Регистрация отключена администратором", 403)
    username = body.username.strip()
    if len(username) < 2:
        raise err("invalid_username", "Логин должен содержать не менее 2 символов")
    if len(body.password) < 8:
        raise err("weak_password", "Пароль должен содержать не менее 8 символов")
    email = _normalize_email(body.email)
    limit(f"register:{client_ip(request)}", 10, 3600)
    if db.execute(select(User).where(User.username == username)).scalar_one_or_none():
        raise err("username_taken", "Этот логин уже занят", 409)
    if email and db.execute(select(User).where(User.email == email)).scalar_one_or_none():
        raise err("email_taken", "Этот email уже используется", 409)
    user = User(
        username=username,
        email=email,
        display_name=(body.display_name or "").strip(),
        password_hash=hash_password(body.password),
    )
    db.add(user)
    db.flush()
    seed_user_defaults(db, user.id)
    db.commit()
    issue_session(db, response, user)
    db.commit()
    return {"username": user.username, "email": user.email}


@router.post("/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ident = body.username.strip()
    ip = client_ip(request)
    if not allow_login(ip, ident):
        raise err("too_many_attempts", "Слишком много попыток. Попробуйте позже", 429)
    user = find_login(db, ident, body.password)
    if not user:
        raise err("invalid_credentials", "Неверный логин или пароль", 401)
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    login_ok(ip, ident)
    issue_session(db, response, user)
    db.commit()
    return {"username": user.username}


@router.post("/auth/password-reset/request")
def password_reset_request(body: PasswordResetRequestIn, request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    if not settings.smtp_enabled or not settings.smtp_host:
        raise err("smtp_disabled", "Сброс пароля по почте недоступен (SMTP не настроен)", 503)
    limit(f"reset:{client_ip(request)}", 10, 300)
    ident = body.identifier.strip()
    if not ident:
        return {"ok": True}
    limit(f"reset-to:{ident.lower()}", 5, 3600)  # чтобы чужую почту не заваливали письмами
    user = db.execute(select(User).where(User.email == ident.lower())).scalar_one_or_none()
    if not user:
        user = db.execute(select(User).where(User.username == ident)).scalar_one_or_none()
    if user and user.email:
        raw_token = new_token()
        db.add(PasswordResetToken(
            user_id=user.id,
            token_hash=token_hash(raw_token),
            expires_at=datetime.now(UTC) + timedelta(minutes=30),
        ))
        db.commit()
        reset_link = f"{settings.app_base_url}/login?reset_token={raw_token}" if settings.app_base_url else ""
        text_body = f"Код для сброса пароля в Лапке: {raw_token}"
        if reset_link:
            text_body += f"\n\nИли откройте ссылку: {reset_link}"
        text_body += "\n\nСрок действия — 30 минут."
        send_email(user.email, "Лапка: сброс пароля", text_body)
    return {"ok": True}


@router.post("/auth/password-reset/confirm")
def password_reset_confirm(body: PasswordResetConfirmIn, request: Request, response: Response,
                           db: Session = Depends(get_db)):
    limit(f"reset-confirm:{client_ip(request)}", 10, 300)
    if len(body.new_password) < 8:
        raise err("weak_password", "Пароль должен содержать не менее 8 символов")
    th = token_hash(body.token.strip())
    rec = db.execute(select(PasswordResetToken).where(PasswordResetToken.token_hash == th)).scalar_one_or_none()
    now = datetime.now(UTC)
    if not rec or rec.used_at is not None or inv.aware(rec.expires_at) < now:
        raise err("invalid_token", "Код сброса недействителен или истёк", 400)
    user = db.get(User, rec.user_id)
    if not user:
        raise err("not_found", "Пользователь не найден", 404)
    user.password_hash = hash_password(body.new_password)
    user.version += 1
    drop_reset_codes(db, user.id)
    for old_sess in db.execute(select(UserSession).where(UserSession.user_id == user.id)).scalars().all():
        db.delete(old_sess)
    db.flush()
    issue_session(db, response, user)
    db.commit()
    return {"ok": True, "username": user.username}


def drop_reset_codes(db: Session, user_id) -> None:
    """Пароль сменили: остальные письма с кодами больше не открывают вход."""
    db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user_id))


def purge_users(db: Session, ids: list[uuid.UUID]) -> None:
    for table in reversed(Base.metadata.sorted_tables):
        if "user_id" in table.c:
            db.execute(delete(table).where(table.c.user_id.in_(ids)))
    db.execute(delete(User).where(User.id.in_(ids)))


def confirm_password(user: User, password: str) -> None:
    limit(f"password:{user.id}", 10, 300)
    if not verify_password(user.password_hash, password):
        raise err("invalid_credentials", "Текущий пароль неверен", 401)
    forgive(f"password:{user.id}")


@router.post("/auth/change-password")
def change_password(body: ChangePasswordIn, request: Request, response: Response,
                    db: Session = Depends(get_db), user: User = Depends(get_current_user),
                    _cookie: None = Depends(require_cookie_session)):
    confirm_password(user, body.current_password)
    if len(body.new_password) < 8:
        raise err("weak_password", "Пароль должен содержать не менее 8 символов")
    user.password_hash = hash_password(body.new_password)
    user.version += 1
    drop_reset_codes(db, user.id)
    for old_sess in db.execute(select(UserSession).where(UserSession.user_id == user.id)).scalars().all():
        db.delete(old_sess)
    db.flush()
    issue_session(db, response, user)
    db.commit()
    return {"ok": True}


@router.post("/auth/delete-account")
def delete_account(body: DeleteAccountIn, response: Response, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user), _cookie: None = Depends(require_cookie_session)):
    """Безвозвратно удаляет мастерскую: все записи, файлы, помощников, сессии и токены."""
    confirm_password(user, body.password)
    # Пока строка занята, никто не допишет записи этому пользователю: внешний ключ дождётся конца и откажет
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    ids = [user.id, *db.execute(select(User.id).where(User.owner_id == user.id)).scalars().all()]
    purge_users(db, ids)
    db.commit()
    # Файлы только после записи в базу: если она не удалась, фото должны остаться
    drop_imports(ids[0])
    folder = get_settings().media_dir / str(ids[0])
    shutil.rmtree(folder, ignore_errors=True)
    if folder.exists():
        logger.error("Account deleted, but its media folder is still on disk: %s", folder)
    response.delete_cookie("swatch_session", path="/")
    response.delete_cookie("swatch_csrf", path="/")
    return {"ok": True}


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
    if staff := db.info.get("staff"):
        # Помощник работает только с заказами, знакомство с приложением ему не нужно
        return {"id": str(staff.id), "username": staff.username, "display_name": staff.display_name, "role": "staff",
                "studio_name": user.display_name,
                "settings": {**(ser(s) if s else {}), "work_mode": "orders", "onboarding_done": True}}
    return {"id": str(user.id), "username": user.username, "email": user.email, "role": "owner",
            "display_name": user.display_name, "settings": ser(s) if s else {}}


# ---------------------------------------------------------------- staff
def staff_out(x: User) -> dict:
    return {"id": str(x.id), "username": x.username, "display_name": x.display_name,
            "needs_password": not x.password_hash, "created_at": inv.aware(x.created_at).isoformat()}


def own_staff(db: Session, user: User, staff_id: str) -> User:
    x = db.get(User, uq(staff_id))
    if not x or x.owner_id != user.id:
        raise err("not_found", "Помощник не найден", 404)
    return x


def sign_out_everywhere(db: Session, user_id) -> None:
    db.execute(delete(UserSession).where(UserSession.user_id == user_id))


@router.get("/staff")
def list_staff(db: Session = Depends(get_db), user: User = Depends(get_current_user),
               _cookie: None = Depends(require_cookie_session)):
    return [staff_out(x) for x in db.execute(
        select(User).where(User.owner_id == user.id).order_by(User.created_at)).scalars().all()]


@router.post("/staff")
def create_staff(body: StaffIn, db: Session = Depends(get_db), user: User = Depends(get_current_user),
                 _cookie: None = Depends(require_cookie_session)):
    username = body.username.strip()
    if len(username) < 2:
        raise err("invalid_username", "Логин должен содержать не менее 2 символов")
    if len(body.password) < 8:
        raise err("weak_password", "Пароль должен содержать не менее 8 символов")
    x = User(username=username, password_hash=hash_password(body.password), owner_id=user.id,
             display_name=body.display_name.strip() or username)
    db.add(x)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise err("username_taken", "Этот логин уже занят", 409)
    return staff_out(x)


@router.patch("/staff/{item_id}")
def patch_staff(item_id: str, body: StaffPatch, db: Session = Depends(get_db),
                user: User = Depends(get_current_user), _cookie: None = Depends(require_cookie_session)):
    x = own_staff(db, user, item_id)
    if body.display_name is not None and body.display_name.strip():
        x.display_name = body.display_name.strip()
    if body.password is not None:
        if len(body.password) < 8:
            raise err("weak_password", "Пароль должен содержать не менее 8 символов")
        x.password_hash = hash_password(body.password)
        sign_out_everywhere(db, x.id)
    x.version += 1
    db.commit()
    return staff_out(x)


@router.delete("/staff/{item_id}")
def delete_staff(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user),
                 _cookie: None = Depends(require_cookie_session)):
    """Вход закрывается сразу на всех устройствах. Заказы и отметки «кто принял оплату» остаются."""
    x = own_staff(db, user, item_id)
    purge_users(db, [x.id])
    db.commit()
    return {"ok": True}


@router.post("/auth/test-email")
def test_email(body: TestEmailIn, user: User = Depends(get_current_user)):
    """Проверка SMTP владельцем: тестовое письмо на указанный адрес."""
    if "@" not in body.to:
        raise err("invalid_email", "Некорректный адрес электронной почты")
    limit(f"test-email:{user.id}", 5, 3600)
    send_email(body.to, "Лапка: проверка почты",
               "Настройки SMTP в Лапке работают: письма отправляются.")
    return {"sent": True, "to": body.to}


@router.get("/settings")
def get_settings_ep(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return ser(user.settings)


@router.patch("/settings")
def patch_settings(body: SettingsPatch, request: Request, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    s = user.settings
    data = body.model_dump(exclude_unset=True)
    if "display_name" in data and data["display_name"] is not None:
        user.display_name = data.pop("display_name")
    else:
        data.pop("display_name", None)
    if "email" in data:
        # На почту приходит код сброса пароля: токену её менять нельзя, как и сам пароль
        require_cookie_session(request)
        new_email = _normalize_email(data.pop("email"))
        if new_email and new_email != user.email:
            exists = db.execute(select(User).where(User.email == new_email)).scalar_one_or_none()
            if exists and exists.id != user.id:
                raise err("email_taken", "Этот email уже используется", 409)
        user.email = new_email
    if "work_mode" in data and data["work_mode"] is not None and data["work_mode"] not in ("self", "orders", "both"):
        raise err("invalid_work_mode", "Недопустимый режим работы")
    if data.get("timezone"):
        try:
            ZoneInfo(data["timezone"])
        except (ZoneInfoNotFoundError, ValueError, OSError):
            raise err("invalid_timezone", "Такого часового пояса нет. Пример: Asia/Almaty")
    for k, v in data.items():
        if v is not None or k == "hourly_rate":  # ставку можно убрать совсем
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
    by_parent: dict[uuid.UUID | None, list[Category]] = defaultdict(list)
    ids = {r.id for r in rows}
    for r in rows:
        key = r.parent_id if r.parent_id in ids else None
        by_parent[key].append(r)
    ordered: list[Category] = []
    def walk(parent_id: uuid.UUID | None):
        for cat in by_parent.get(parent_id, []):
            ordered.append(cat)
            walk(cat.id)
    walk(None)
    return [ser(r) for r in ordered]


def _check_category_duplicate(
    db: Session,
    user_id: uuid.UUID,
    name: str,
    parent_id: uuid.UUID | None,
    exclude_id: uuid.UUID | None = None,
) -> None:
    target = name.casefold()
    stmt = select(Category.id, Category.name).where(
        Category.user_id == user_id,
        ~Category.archived,
        Category.parent_id == parent_id,
    )
    if exclude_id is not None:
        stmt = stmt.where(Category.id != exclude_id)
    for _cid, existing_name in db.execute(stmt).all():
        if existing_name.casefold() == target:
            raise err("category_exists", "Такая категория уже существует", 409)


@router.post("/categories")
def create_category(body: NameIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    name = body.name.strip()
    if not name:
        raise err("invalid_name", "Введите название категории")
    parent_id = uq(body.parent_id)
    _check_category_duplicate(db, user.id, name, parent_id)
    c = Category(user_id=user.id, name=name, parent_id=parent_id, sort_order=body.sort_order)
    db.add(c)
    db.commit()
    return ser(c)


@router.patch("/categories/{item_id}")
def patch_category(item_id: str, body: NameIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    c = own(db, Category, user.id, item_id, "Категория")
    name = body.name.strip() or c.name
    parent_id = uq(body.parent_id) if body.parent_id is not None else c.parent_id
    if parent_id and parent_id != c.parent_id and parent_id in descendant_category_ids(db, user.id, c.id):
        raise err("invalid_category", "Категорию нельзя вложить в саму себя")
    _check_category_duplicate(db, user.id, name, parent_id, exclude_id=c.id)
    c.name = name
    if body.parent_id is not None:
        c.parent_id = parent_id
    if "sort_order" in body.model_fields_set:
        c.sort_order = body.sort_order
    c.version += 1
    db.commit()
    return ser(c)


@router.delete("/categories/{item_id}")
def archive_category(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Category, user.id, item_id, "Категория")
    c.archived = True
    c.archived_at = datetime.now(UTC)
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


@router.patch("/storage-locations/{item_id}")
def patch_storage(item_id: str, body: NameIn, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    s = own(db, StorageLocation, user.id, item_id, "Место хранения")
    s.name = body.name.strip() or s.name
    db.commit()
    return ser(s)


@router.delete("/storage-locations/{item_id}")
def delete_storage(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = own(db, StorageLocation, user.id, item_id, "Место хранения")
    s.archived = True
    s.archived_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}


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


@router.patch("/work-stages/{item_id}")
def patch_stage(item_id: str, body: WorkStagePatch, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    s = own(db, WorkStage, user.id, item_id, "Этап")
    updates = body.model_dump(exclude_unset=True)
    if "name" in updates:
        nm = (updates["name"] or "").strip()
        if not nm:
            raise err("invalid_stage", "Укажите название этапа", 400)
        s.name = nm
    if "sort_order" in updates and updates["sort_order"] is not None:
        s.sort_order = int(updates["sort_order"])
    db.commit()
    return ser(s)


@router.delete("/work-stages/{item_id}")
def delete_stage(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = own(db, WorkStage, user.id, item_id, "Этап")
    s.archived = True
    s.archived_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- materials
def _calc_actual_from_rows(rows: list[tuple[str, Decimal]]) -> Decimal:
    total = Decimal(0)
    for t, q in rows:
        qv = Decimal(q)
        if t in inv.INCREASE_TYPES or t == "adjustment":
            total += qv
        elif t in inv.DECREASE_TYPES:
            total -= qv
    return total


def material_extra(db: Session, m: Material) -> dict:
    return materials_extra_bulk(db, m.user_id, [m])[m.id]


def _chunked(seq: list, size: int = 400):
    for i in range(0, len(seq), size):
        yield seq[i:i + size]


def materials_extra_bulk(
    db: Session,
    user_id: uuid.UUID,
    materials: list[Material],
    *,
    out_batches: list[MaterialBatch] | None = None,
) -> dict[uuid.UUID, dict]:
    if not materials:
        return {}
    mat_ids = [m.id for m in materials]
    use_user_scan = len(mat_ids) > 200
    mat_set = set(mat_ids)

    batches_by_mat: dict[uuid.UUID, list[MaterialBatch]] = defaultdict(list)
    b_stmt = select(MaterialBatch).where(MaterialBatch.user_id == user_id)
    if not use_user_scan:
        b_stmt = b_stmt.where(MaterialBatch.material_id.in_(mat_ids))
    for b in db.execute(b_stmt.order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().all():
        if not use_user_scan or b.material_id in mat_set:
            batches_by_mat[b.material_id].append(b)
            if out_batches is not None:
                out_batches.append(b)

    actual_by_mat: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    actual_by_batch: dict[tuple[uuid.UUID, uuid.UUID], Decimal] = defaultdict(Decimal)
    last_used_by_mat: dict[uuid.UUID, datetime] = {}
    sm_stmt = select(
        StockMovement.material_id,
        StockMovement.batch_id,
        StockMovement.type,
        StockMovement.qty,
        StockMovement.created_at,
    ).where(StockMovement.user_id == user_id)
    if not use_user_scan:
        sm_stmt = sm_stmt.where(StockMovement.material_id.in_(mat_ids))
    for mid, bid, mtype, qty, created_at in db.execute(sm_stmt).all():
        if use_user_scan and mid not in mat_set:
            continue
        if mtype == "consumption" and created_at:
            prev = last_used_by_mat.get(mid)
            if prev is None or inv.aware(created_at) > inv.aware(prev):
                last_used_by_mat[mid] = created_at
        if mtype in ("reserve", "release_reserve"):
            continue
        delta = Decimal(qty) if (mtype in inv.INCREASE_TYPES or mtype == "adjustment") else (-Decimal(qty) if mtype in inv.DECREASE_TYPES else Decimal(0))
        if delta:
            actual_by_mat[mid] += delta
            if bid:
                actual_by_batch[(mid, bid)] += delta

    reserved_by_mat: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    reserved_by_batch: dict[tuple[uuid.UUID, uuid.UUID], Decimal] = defaultdict(Decimal)
    reserved_by_cut: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    sr_stmt = select(
        StockReservation.material_id,
        StockReservation.batch_id,
        StockReservation.cut_id,
        StockReservation.qty,
    ).where(
        StockReservation.user_id == user_id,
        StockReservation.status == "active",
    )
    if not use_user_scan:
        sr_stmt = sr_stmt.where(StockReservation.material_id.in_(mat_ids))
    for mid, bid, cid, rqty in db.execute(sr_stmt).all():
        if use_user_scan and mid not in mat_set:
            continue
        q_dec = Decimal(rqty or 0)
        reserved_by_mat[mid] += q_dec
        if bid:
            reserved_by_batch[(mid, bid)] += q_dec
        if cid:
            reserved_by_cut[cid] += q_dec

    cuts_by_mat: dict[uuid.UUID, list[dict]] = defaultdict(list)
    for chunk in _chunked(mat_ids, 400):
        for c in db.execute(
            select(FabricCut).where(
                FabricCut.material_id.in_(chunk),
                FabricCut.status == "active",
            )
        ).scalars().all():
            cuts_by_mat[c.material_id].append(ser(c))

    media_ids = list({m.primary_media_id for m in materials if m.primary_media_id})
    media_map: dict[uuid.UUID, MediaAsset] = {}
    for chunk in _chunked(media_ids, 400):
        for asset in db.execute(select(MediaAsset).where(MediaAsset.id.in_(chunk), ~MediaAsset.archived)).scalars().all():
            media_map[asset.id] = asset

    out: dict[uuid.UUID, dict] = {}
    for m in materials:
        batches = batches_by_mat.get(m.id, [])
        actual = actual_by_mat.get(m.id, Decimal(0))
        reserved = reserved_by_mat.get(m.id, Decimal(0))
        free_dec = max(Decimal(0), actual - reserved)
        mat_cuts = cuts_by_mat.get(m.id, [])
        in_stock_batches = [
            b for b in batches if actual_by_batch.get((m.id, b.id), Decimal(0)) > 0
        ]
        if mat_cuts and m.base_unit == "m":
            cut_frees: list[Decimal] = []
            for c in mat_cuts:
                cut_len = Decimal(c.get("remaining_length_mm") or 0) / Decimal(1000)
                cut_res = reserved_by_cut.get(uuid.UUID(c["id"]), Decimal(0))
                cf = max(Decimal(0), cut_len - cut_res)
                if c.get("batch_id"):
                    bid = uuid.UUID(c["batch_id"])
                    batch_act = actual_by_batch.get((m.id, bid), Decimal(0))
                    if batch_act > 0:
                        batch_free = max(Decimal(0), batch_act - reserved_by_batch.get((m.id, bid), Decimal(0)))
                        cf = min(cf, batch_free)
                cut_frees.append(min(cf, free_dec))
            max_free_piece = max(cut_frees, default=Decimal(0))
            pieces_count = len(mat_cuts)
        elif len(in_stock_batches) > 1:
            batch_frees = [
                min(free_dec, max(Decimal(0), actual_by_batch[(m.id, b.id)] - reserved_by_batch.get((m.id, b.id), Decimal(0))))
                for b in in_stock_batches
            ]
            max_free_piece = max(batch_frees, default=Decimal(0))
            pieces_count = len(in_stock_batches)
        else:
            max_free_piece = free_dec
            pieces_count = 1 if free_dec > 0 else 0
        priced_in_stock = [
            float(b.unit_cost) for b in batches
            if b.unit_cost is not None and actual_by_batch.get((m.id, b.id), Decimal(0)) > 0
        ]
        priced_all = [float(b.unit_cost) for b in batches if b.unit_cost is not None]
        priced = priced_in_stock or priced_all
        media = media_map.get(m.primary_media_id) if m.primary_media_id else None
        media_dims = {"primary_media_width": media.width, "primary_media_height": media.height} if media else {}
        last_used = last_used_by_mat.get(m.id)
        out[m.id] = {
            "actual_qty": float(actual),
            "reserved_qty": float(reserved),
            "free_qty": float(actual - reserved),
            "max_free_piece": round(float(max_free_piece), 3),
            "pieces_count": pieces_count,
            "unit_cost": priced[0] if priced else None,
            "min_unit_cost": min(priced) if priced else None,
            "max_unit_cost": max(priced) if priced else None,
            **media_dims,
            "primary_media_url": f"/api/v1/media/{media.id}/content?v=2&variant=thumb" if media else None,
            "cuts": mat_cuts,
            "last_used_at": last_used.isoformat() if last_used else None,
            "batches_count": len(batches),
        }
    return out


def descendant_category_ids(db: Session, user_id: uuid.UUID, root_id: uuid.UUID) -> set[uuid.UUID]:
    ids = {root_id}
    changed = True
    all_cats = db.execute(select(Category).where(Category.user_id == user_id)).scalars().all()
    while changed:
        changed = False
        for c in all_cats:
            if c.parent_id in ids and c.id not in ids:
                ids.add(c.id)
                changed = True
    return ids


def _query_materials_page(
    db: Session,
    user: User,
    *,
    q: str = "",
    category_id: str | None = None,
    archived: bool = False,
    has_stock: str | None = None,
    min_cut: int | None = None,
    min_free_piece: float | None = None,
    min_width: int | None = None,
    tag: str = "",
    min_price: float | None = None,
    max_price: float | None = None,
    sort: str = "created_desc",
    page: int = 1,
    size: int = 48,
) -> dict:
    q = q.lower()
    stmt = select(Material).where(Material.user_id == user.id, Material.archived == archived)
    if category_id:
        ids = descendant_category_ids(db, user.id, uq(category_id))
        stmt = stmt.where(Material.category_id.in_(ids))
    if min_width:
        stmt = stmt.where(Material.width_mm >= min_width)
    materials = db.execute(stmt).scalars().all()
    extras_map = materials_extra_bulk(db, user.id, materials)
    out = []
    for m in materials:
        extra = extras_map[m.id]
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
        if min_cut and not any(c["remaining_length_mm"] >= min_cut for c in extra["cuts"]):
            continue
        if min_free_piece and extra["max_free_piece"] < min_free_piece - 1e-6:
            continue
        if min_price and (extra["unit_cost"] is None or extra["unit_cost"] < min_price):
            continue
        if max_price and (extra["unit_cost"] is None or extra["unit_cost"] > max_price):
            continue
        out.append(ser(m, extra))
    keys = {
        "created_desc": lambda x: x["created_at"], "name": lambda x: x["name"].lower(),
        "price": lambda x: x["unit_cost"] or -1, "qty": lambda x: x["actual_qty"],
        "last_used": lambda x: x["last_used_at"] or "",
    }
    if sort == "created_desc":
        out.sort(
            key=lambda x: (
                1 if x["actual_qty"] > 0 else 0,
                1 if x.get("primary_media_id") else 0,
                x["created_at"],
            ),
            reverse=True,
        )
    else:
        out.sort(key=keys.get(sort, keys["created_desc"]), reverse=sort != "name")
    total = len(out)
    return {
        "items": out[(page - 1) * size: page * size],
        "total": total,
        "page": page,
        "page_size": size,
    }


@router.get("/materials")
def list_materials(request: Request, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    page, size = page_params(request)
    return _query_materials_page(
        db,
        user,
        q=request.query_params.get("q") or "",
        category_id=request.query_params.get("category_id"),
        archived=request.query_params.get("archived") == "true",
        has_stock=request.query_params.get("has_stock"),
        min_cut=query_number(request, "min_cut_length_mm"),
        min_free_piece=query_number(request, "min_free_piece", kind=float),
        min_width=query_number(request, "min_width_mm"),
        tag=request.query_params.get("tag") or "",
        min_price=query_number(request, "min_price", kind=float),
        max_price=query_number(request, "max_price", kind=float),
        sort=request.query_params.get("sort", "created_desc"),
        page=page,
        size=size,
    )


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
    for t in dict.fromkeys(m.tags or []):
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
        if body.material_type == "fabric" and body.unit == "m" and not cuts and body.width_mm:
            cuts = [{"length_mm": int(body.qty * 1000), "width_mm": body.width_mm}]
        inv.receive_batch(db, user_id=user.id, material=m, qty=Decimal(body.qty),
                          unit=body.unit, unit_cost=unit_cost, cuts=cuts, currency=own_currency(user))
    db.commit()
    return ser(m, material_extra(db, m))


@router.get("/materials/{item_id}")
def get_material_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    batches = db.execute(select(MaterialBatch).where(
        MaterialBatch.material_id == m.id).order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().all()
    cuts = db.execute(select(FabricCut).where(FabricCut.material_id == m.id)).scalars().all()
    media = db.execute(select(MediaAsset).where(
        MediaAsset.user_id == user.id, MediaAsset.owner_type == "material",
        MediaAsset.owner_id == m.id, ~MediaAsset.archived).order_by(MediaAsset.sort_order)).scalars().all()
    # По расходам, а не по движениям: отменённый расход в движениях остаётся вместе с возвратом
    usage = db.execute(select(MaterialConsumption).where(MaterialConsumption.material_id == m.id)
                       .order_by(MaterialConsumption.created_at.desc()).limit(50)).scalars().all()
    usage_names = {pid: (pname, client or "") for pid, pname, client in db.execute(
        select(Project.id, Project.name, Order.client_name)
        .outerjoin(OrderProject, OrderProject.project_id == Project.id)
        .outerjoin(Order, Order.id == OrderProject.order_id)
        .where(Project.user_id == user.id, Project.id.in_({u.project_id for u in usage if u.project_id}))).all()}
    all_movements = db.execute(
        select(
            StockMovement.batch_id,
            StockMovement.type,
            StockMovement.qty,
            StockMovement.created_at,
        ).where(
            StockMovement.user_id == user.id,
            StockMovement.material_id == m.id,
        )
    ).all()
    actual_total = Decimal(0)
    actual_by_batch: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    last_used: datetime | None = None
    for bid, mtype, qty, created_at in all_movements:
        if mtype == "consumption" and created_at and (last_used is None or inv.aware(created_at) > inv.aware(last_used)):
            last_used = created_at
        if mtype in ("reserve", "release_reserve"):
            continue
        delta = (
            Decimal(qty)
            if (mtype in inv.INCREASE_TYPES or mtype == "adjustment")
            else (-Decimal(qty) if mtype in inv.DECREASE_TYPES else Decimal(0))
        )
        if delta:
            actual_total += delta
            if bid:
                actual_by_batch[bid] += delta

    active_res = db.execute(select(StockReservation).where(
        StockReservation.user_id == user.id,
        StockReservation.material_id == m.id,
        StockReservation.status == "active",
    )).scalars().all()
    reserved_total = Decimal(0)
    reserved_by_batch: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    reserved_by_cut: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    res_proj_ids: set[uuid.UUID] = set()
    batch_res_map: dict[uuid.UUID, dict[uuid.UUID, Decimal]] = defaultdict(dict)
    for r in active_res:
        rq = Decimal(r.qty)
        reserved_total += rq
        if r.cut_id:
            reserved_by_cut[r.cut_id] += rq
        if r.batch_id:
            reserved_by_batch[r.batch_id] += rq
            if r.project_id:
                res_proj_ids.add(r.project_id)
                prev = batch_res_map[r.batch_id].get(r.project_id, Decimal(0))
                batch_res_map[r.batch_id][r.project_id] = prev + rq

    res_proj_names = {
        p.id: p.name
        for p in (
            db.execute(select(Project).where(Project.id.in_(res_proj_ids))).scalars().all()
            if res_proj_ids else []
        )
    }

    priced_in_stock = [
        float(b.unit_cost) for b in batches
        if b.unit_cost is not None and actual_by_batch.get(b.id, Decimal(0)) > 0
    ]
    priced_all = [float(b.unit_cost) for b in batches if b.unit_cost is not None]
    priced = priced_in_stock or priced_all
    primary_media = None
    if m.primary_media_id:
        primary_media = next((x for x in media if x.id == m.primary_media_id), None)
        if primary_media is None:
            cand = db.get(MediaAsset, m.primary_media_id)
            primary_media = cand if (cand and not cand.archived) else None
    media_dims = (
        {"primary_media_width": primary_media.width, "primary_media_height": primary_media.height}
        if primary_media else {}
    )
    active_cuts = [ser(c) for c in cuts if c.status == "active"]
    free_dec = max(Decimal(0), actual_total - reserved_total)
    in_stock_batches = [b for b in batches if actual_by_batch.get(b.id, Decimal(0)) > 0]
    if active_cuts and m.base_unit == "m":
        cut_frees: list[Decimal] = []
        for c in active_cuts:
            cut_len = Decimal(c.get("remaining_length_mm") or 0) / Decimal(1000)
            cut_res = reserved_by_cut.get(uuid.UUID(c["id"]), Decimal(0))
            cf = max(Decimal(0), cut_len - cut_res)
            if c.get("batch_id"):
                bid = uuid.UUID(c["batch_id"])
                batch_act = actual_by_batch.get(bid, Decimal(0))
                if batch_act > 0:
                    batch_free = max(Decimal(0), batch_act - reserved_by_batch.get(bid, Decimal(0)))
                    cf = min(cf, batch_free)
            cut_frees.append(min(cf, free_dec))
        max_free_piece = max(cut_frees, default=Decimal(0))
        pieces_count = len(active_cuts)
    elif len(in_stock_batches) > 1:
        batch_frees = [
            min(free_dec, max(Decimal(0), actual_by_batch[b.id] - reserved_by_batch.get(b.id, Decimal(0))))
            for b in in_stock_batches
        ]
        max_free_piece = max(batch_frees, default=Decimal(0))
        pieces_count = len(in_stock_batches)
    else:
        max_free_piece = free_dec
        pieces_count = 1 if free_dec > 0 else 0
    mat_extra = {
        "actual_qty": float(actual_total),
        "reserved_qty": float(reserved_total),
        "free_qty": float(actual_total - reserved_total),
        "max_free_piece": round(float(max_free_piece), 3),
        "pieces_count": pieces_count,
        "unit_cost": priced[0] if priced else None,
        "min_unit_cost": min(priced) if priced else None,
        "max_unit_cost": max(priced) if priced else None,
        **media_dims,
        "primary_media_url": f"/api/v1/media/{primary_media.id}/content?v=2&variant=thumb" if primary_media else None,
        "cuts": active_cuts,
        "last_used_at": last_used.isoformat() if last_used else None,
        "batches_count": len(batches),
    }
    return {
        **ser(m, mat_extra),
        "batches": [
            ser(b, {
                "remaining_qty": float(actual_by_batch.get(b.id, Decimal(0))),
                "reserved_qty": float(reserved_by_batch.get(b.id, Decimal(0))),
                "reserved_projects": [
                    {
                        "project_id": str(pid),
                        "project_name": res_proj_names.get(pid, ""),
                        "qty": float(qval),
                    }
                    for pid, qval in batch_res_map.get(b.id, {}).items()
                ],
            })
            for b in batches
        ],
        "all_cuts": [ser(c) for c in cuts],
        "media": [ser(x, {"url": f"/api/v1/media/{x.id}/content?v=2&variant=thumb"}) for x in media],
        "usage": [ser(u, {"qty": float(u.actual_qty), "project_name": usage_names.get(u.project_id, ("", ""))[0],
                          "client_name": usage_names.get(u.project_id, ("", ""))[1]}) for u in usage],
    }


@router.patch("/materials/{item_id}")
def patch_material(item_id: str, body: MaterialIn, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    if "base_unit" in body.model_fields_set and body.base_unit != m.base_unit and db.execute(
            select(StockMovement.id).where(StockMovement.material_id == m.id).limit(1)).first():
        raise err("material_unit_locked", "Единицу не поменять: по материалу уже есть движения", 409)
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is not None or k in ("category_id", "storage_location_id", "primary_media_id",
                                  "width_mm", "density_gm2", "repeat_mm", "shrinkage_percent",
                                  "units_per_package"):
            if k in ("category_id", "storage_location_id", "primary_media_id"):
                v = uq(v)
            setattr(m, k, v)
    if m.archived and m.archived_at is None:
        m.archived_at = datetime.now(UTC)
    elif not m.archived and m.archived_at is not None:
        m.archived_at = None
    m.version += 1
    db.commit()
    return ser(m, material_extra(db, m))


def own_currency(user: User) -> str:
    return (user.settings.currency if user.settings else "") or "KZT"


@router.post("/materials/{item_id}/batches")
def add_batch(item_id: str, body: BatchIn, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    batch = inv.receive_batch(
        db, user_id=user.id, material=m, qty=Decimal(body.qty), unit=body.unit,
        unit_cost=body.unit_cost, currency=body.currency or own_currency(user), supplier=body.supplier,
        purchased_at=body.purchased_at, cuts=body.cuts, comment=body.comment)
    db.commit()
    return ser(batch)


@router.get("/materials/{item_id}/take")
def preview_take(item_id: str, qty: Decimal, project_id: str | None = None, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    """Из каких партий уйдёт расход, если партию не выбирать: говорим до списания, а не после."""
    m = own(db, Material, user.id, item_id, "Материал")
    inv.settle_unbatched(db, user.id, m.id)  # без commit: только чтобы показать то же, что спишется
    parts, missing = inv.take_from_batches(db, user.id, m.id, max(Decimal(0), qty), uq(project_id))
    return {"missing": float(missing), "parts": [{
        "batch_id": str(bid), "qty": float(part), "unit_cost": float(b.unit_cost) if b.unit_cost is not None else None,
        "currency": b.currency, "purchased_at": inv.aware(b.purchased_at).isoformat() if b.purchased_at else None}
        for bid, part in parts if (b := db.get(MaterialBatch, bid))]}


@router.get("/materials/{item_id}/batches")
def list_batches(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    rows = db.execute(select(MaterialBatch).where(MaterialBatch.material_id == m.id)).scalars().all()
    return [ser(b) for b in rows]


@router.patch("/materials/{item_id}/batches/{batch_id}")
def patch_batch(item_id: str, batch_id: str, body: BatchPatch, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    b = own(db, MaterialBatch, user.id, batch_id, "Партия")
    if b.material_id != m.id:
        raise err("not_found", "Партия не найдена", 404)
    updates = body.model_dump(exclude_unset=True)
    if "unit_cost" in updates:
        b.unit_cost = Decimal(updates["unit_cost"]) if updates["unit_cost"] is not None else None
    if updates.get("currency"):
        b.currency = str(updates["currency"]).strip()[:8]
    receipt = db.execute(select(StockMovement).where(
        StockMovement.batch_id == b.id, StockMovement.type == "receipt")).scalars().first()
    if receipt:  # «Закупки» в отчёте считаются по движению
        receipt.unit_cost_snapshot, receipt.currency = b.unit_cost, b.currency
    if "supplier" in updates:
        b.supplier = "" if updates["supplier"] is None else str(updates["supplier"])
    if "comment" in updates:
        b.comment = "" if updates["comment"] is None else str(updates["comment"])
    if "purchased_at" in updates and updates["purchased_at"] is not None:
        b.purchased_at = updates["purchased_at"]
        if receipt:
            receipt.created_at = b.purchased_at
    db.commit()
    return ser(b)


@router.post("/materials/{item_id}/cuts")
def add_cut(item_id: str, body: CutIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = own(db, Material, user.id, item_id, "Материал")
    if body.batch_id and own(db, MaterialBatch, user.id, body.batch_id, "Партия").material_id != m.id:
        raise err("not_found", "Партия не найдена", 404)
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
    try:
        length = int(body.get("new_length_mm"))
    except (TypeError, ValueError):
        raise err("invalid_fabric_cut", "Некорректная длина новой части отреза")
    new_cut = inv.split_cut(db, user_id=user.id, cut=cut, new_length_mm=length,
                            description=str(body.get("description") or ""))
    db.commit()
    return ser(new_cut)


def _ensure_cut_not_reserved(db: Session, user_id: uuid.UUID, cut: FabricCut) -> None:
    if db.execute(select(StockReservation.id).where(
        StockReservation.user_id == user_id,
        StockReservation.cut_id == cut.id,
        StockReservation.status == "active",
    ).limit(1)).first():
        raise err("cut_reserved", "Отрез отложен под изделие, сначала верните его на склад", 409)


@router.patch("/fabric-cuts/{cut_id}")
def patch_cut(cut_id: str, body: CutPatch, db: Session = Depends(get_db),
              user: User = Depends(get_current_user)):
    cut = own(db, FabricCut, user.id, cut_id, "Отрез")
    updates = body.model_dump(exclude_unset=True)
    if "width_mm" in updates and updates["width_mm"] is not None:
        if int(updates["width_mm"]) <= 0:
            raise err("invalid_cut", "Ширина отреза должна быть больше нуля", 400)
        cut.width_mm = int(updates["width_mm"])
    if "remaining_length_mm" in updates and updates["remaining_length_mm"] is not None:
        if int(updates["remaining_length_mm"]) < 0:
            raise err("invalid_cut", "Остаток длины не может быть отрицательным", 400)
        if int(updates["remaining_length_mm"]) > cut.length_mm:
            raise err("invalid_cut", "Остаток не может быть длиннее самого отреза", 400)
        cut.remaining_length_mm = int(updates["remaining_length_mm"])
    if "is_irregular" in updates and updates["is_irregular"] is not None:
        cut.is_irregular = bool(updates["is_irregular"])
    if "description" in updates:
        cut.description = "" if updates["description"] is None else str(updates["description"])
    if "media_id" in updates:
        cut.media_id = own(db, MediaAsset, user.id, updates["media_id"], "Фото").id if updates["media_id"] else None
    if "status" in updates and updates["status"] is not None:
        st = str(updates["status"]).strip()
        if st not in ("active", "consumed", "archived"):
            raise err("invalid_cut_status", f"Недопустимый статус отреза: {st}", 400)
        if st != "active":
            _ensure_cut_not_reserved(db, user.id, cut)
        cut.status = st
    cut.version += 1
    db.commit()
    return ser(cut)


@router.delete("/fabric-cuts/{cut_id}")
def delete_cut(cut_id: str, db: Session = Depends(get_db),
               user: User = Depends(get_current_user)):
    cut = own(db, FabricCut, user.id, cut_id, "Отрез")
    _ensure_cut_not_reserved(db, user.id, cut)
    cut.status = "archived"
    cut.version += 1
    db.commit()
    return {"ok": True}


@router.post("/stock-movements/adjustment")
def adjustment(body: AdjustmentIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    m = inv.get_material(db, user.id, uq(body.material_id))
    mv = inv.adjust_stock(db, user_id=user.id, material=m, delta=Decimal(body.qty_delta), unit=body.unit,
                          batch_id=uq(body.batch_id), comment=body.comment, idempotency_key=body.idempotency_key)
    db.commit()
    return ser(mv)


@router.get("/stock-movements")
def list_movements(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    filters = [StockMovement.user_id == user.id]
    if request.query_params.get("material_id"):
        filters.append(StockMovement.material_id == uq(request.query_params["material_id"]))
    if request.query_params.get("project_id"):
        filters.append(StockMovement.project_id == uq(request.query_params["project_id"]))
    page, size = page_params(request)
    total = int(db.execute(select(func.count(StockMovement.id)).where(*filters)).scalar_one())
    slice_rows = db.execute(
        select(StockMovement)
        .where(*filters)
        .order_by(StockMovement.created_at.desc())
        .offset((page - 1) * size)
        .limit(size)
    ).scalars().all()
    mat_ids = list({r.material_id for r in slice_rows if r.material_id})
    proj_ids = list({r.project_id for r in slice_rows if r.project_id})
    mat_names: dict[uuid.UUID, str] = {}
    for chunk in _chunked(mat_ids, 400):
        for mid, mname in db.execute(select(Material.id, Material.name).where(Material.id.in_(chunk))).all():
            mat_names[mid] = mname or ""
    proj_names: dict[uuid.UUID, str] = {}
    for chunk in _chunked(proj_ids, 400):
        for pid, pname in db.execute(select(Project.id, Project.name).where(Project.id.in_(chunk))).all():
            proj_names[pid] = pname or ""
    out = [
        ser(r, {
            "material_name": mat_names.get(r.material_id, "") if r.material_id else "",
            "project_name": proj_names.get(r.project_id, "") if r.project_id else "",
        })
        for r in slice_rows
    ]
    return paginate(request, out, total)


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
    order_client_name = None
    order_deadline = None
    link = db.execute(select(OrderProject).where(OrderProject.project_id == p.id)).scalar_one_or_none()
    if link:
        ord_obj = db.get(Order, link.order_id)
        if ord_obj and ord_obj.user_id == p.user_id and not ord_obj.archived and ord_obj.status != "cancelled":
            order_client_name = ord_obj.client_name
            order_deadline = ord_obj.deadline.isoformat() if ord_obj.deadline else None
    return {
        "primary_media_url": primary_media_url(db, p.primary_media_id),
        "total_work_seconds": spent,
        "materials_count": db.execute(select(func.count(ProjectMaterial.id)).where(
            ProjectMaterial.project_id == p.id)).scalar_one(),
        "order_client_name": order_client_name,
        "order_deadline": order_deadline,
    }


def projects_extra_bulk(db: Session, user_id: uuid.UUID, projects: list[Project]) -> dict[uuid.UUID, dict]:
    if not projects:
        return {}
    proj_ids = [p.id for p in projects]
    use_user_scan = len(proj_ids) > 200
    proj_set = set(proj_ids)

    spent_by_proj: dict[uuid.UUID, int] = defaultdict(int)
    ws_stmt = select(WorkSession).where(WorkSession.user_id == user_id)
    if not use_user_scan:
        ws_stmt = ws_stmt.where(WorkSession.project_id.in_(proj_ids))
    for ws in db.execute(ws_stmt).scalars().all():
        if not use_user_scan or ws.project_id in proj_set:
            spent_by_proj[ws.project_id] += elapsed_seconds(ws)

    mat_counts: dict[uuid.UUID, int] = {}
    for chunk in _chunked(proj_ids, 400):
        for pid, cnt in db.execute(
            select(ProjectMaterial.project_id, func.count(ProjectMaterial.id)).where(
                ProjectMaterial.project_id.in_(chunk),
            ).group_by(ProjectMaterial.project_id)
        ).all():
            mat_counts[pid] = int(cnt)

    links = []
    for chunk in _chunked(proj_ids, 400):
        links.extend(
            db.execute(select(OrderProject).where(OrderProject.project_id.in_(chunk))).scalars().all()
        )
    order_ids = list({ln.order_id for ln in links})
    order_map: dict[uuid.UUID, Order] = {}
    for chunk in _chunked(order_ids, 400):
        for o in db.execute(
            select(Order).where(
                Order.id.in_(chunk),
                Order.user_id == user_id,
                ~Order.archived,
                Order.status != "cancelled",
            )
        ).scalars().all():
            order_map[o.id] = o
    order_by_proj: dict[uuid.UUID, Order] = {}
    for ln in links:
        ord_obj = order_map.get(ln.order_id)
        if ord_obj:
            order_by_proj[ln.project_id] = ord_obj

    media_ids = list({p.primary_media_id for p in projects if p.primary_media_id})
    existing_media: set[uuid.UUID] = set()
    for chunk in _chunked(media_ids, 400):
        existing_media.update(
            db.execute(select(MediaAsset.id).where(MediaAsset.id.in_(chunk), ~MediaAsset.archived)).scalars().all()
        )

    out: dict[uuid.UUID, dict] = {}
    for p in projects:
        ord_obj = order_by_proj.get(p.id)
        out[p.id] = {
            "primary_media_url": (
                f"/api/v1/media/{p.primary_media_id}/content?v=2&variant=thumb"
                if p.primary_media_id and p.primary_media_id in existing_media
                else None
            ),
            "total_work_seconds": spent_by_proj.get(p.id, 0),
            "materials_count": int(mat_counts.get(p.id, 0)),
            "order_client_name": ord_obj.client_name if ord_obj else None,
            "order_deadline": ord_obj.deadline.isoformat() if (ord_obj and ord_obj.deadline) else None,
        }
    return out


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
    rows = [p for p in db.execute(
                # То, что шьётся сейчас, всегда сверху
                stmt.order_by((Project.status == "in_progress").desc(), Project.created_at.desc())).scalars().all()
            if not q or q in p.name.lower()]
    page, size = page_params(request)
    sliced = rows[(page - 1) * size: page * size]
    extras_map = projects_extra_bulk(db, user.id, sliced)
    out = [ser(p, extras_map[p.id]) for p in sliced]
    return paginate(request, out, len(rows))


def known_status(status: str | None) -> str | None:
    if status and status not in STATUS_NAMES:
        raise err("invalid_project_status", f"Неизвестный статус изделия: {status}")
    return status


@router.post("/projects")
def create_project(body: ProjectIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = body.model_dump()
    data["primary_media_id"] = uq(data.get("primary_media_id"))
    rate = data.get("hourly_rate")
    if rate is None and user.settings and user.settings.hourly_rate is not None:
        rate = user.settings.hourly_rate
    p = Project(user_id=user.id, name=body.name.strip(), hourly_rate=rate,
                status=known_status(body.status) or "idea",
                **{k: v for k, v in data.items() if k not in ("name", "status", "hourly_rate")})
    db.add(p)
    db.commit()
    return ser(p, project_extra(db, p))


@router.get("/projects/{item_id}")
def get_project_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pm_rows = db.execute(select(ProjectMaterial).where(ProjectMaterial.project_id == p.id)).scalars().all()
    mat_ids = list({pm.material_id for pm in pm_rows if pm.material_id})
    mat_objs = (
        db.execute(select(Material).where(Material.id.in_(mat_ids))).scalars().all()
        if mat_ids else []
    )
    mat_map = {m.id: m for m in mat_objs}
    mat_batches: list[MaterialBatch] = []
    mat_extras = materials_extra_bulk(db, user.id, mat_objs, out_batches=mat_batches) if mat_objs else {}
    proj_reservations = db.execute(
        select(StockReservation).where(
            StockReservation.user_id == user.id,
            StockReservation.project_id == p.id,
            StockReservation.status == "active",
        )
    ).scalars().all()
    pm_res_map: dict[uuid.UUID, float] = defaultdict(float)
    pm_res_value: dict[uuid.UUID, list] = defaultdict(list)
    batch_costs = {b.id: inv.batch_unit_cost(b) for b in mat_batches}
    for r in proj_reservations:
        if r.project_material_id is not None:
            pm_res_map[r.project_material_id] += float(r.qty or 0)
            pm_res_value[r.project_material_id].append((Decimal(r.qty or 0), batch_costs.get(r.batch_id)))
    materials = []
    for pm in pm_rows:
        extra = {}
        if pm.material_id:
            material = mat_map.get(pm.material_id)
            if material:
                me = mat_extras[material.id]
                extra = {
                    "material_name": material.name,
                    "actual_qty": me["actual_qty"],
                    "free_qty": me["free_qty"],
                    "reserved_qty": me["reserved_qty"],
                    "max_free_piece": me["max_free_piece"],
                    "pieces_count": me["pieces_count"],
                    "unit_cost": me["unit_cost"],
                    "min_unit_cost": me["min_unit_cost"],
                    "max_unit_cost": me["max_unit_cost"],
                    "primary_media_url": me["primary_media_url"],
                }
        held = [x for x in pm_res_value.get(pm.id, []) if x[0] > 0]
        materials.append(ser(pm, {
            **extra, "reserved_qty": pm_res_map.get(pm.id, 0.0),
            "reserved_unit_cost": float(inv.average_cost(held)) if held and all(c is not None for _, c in held) else None}))
    consumptions = db.execute(select(inv.MaterialConsumption).where(
        inv.MaterialConsumption.project_id == p.id)).scalars().all()
    expenses = db.execute(select(ProjectExpense).where(ProjectExpense.project_id == p.id, ~ProjectExpense.archived)).scalars().all()
    sessions = db.execute(select(WorkSession).where(
        WorkSession.project_id == p.id).order_by(WorkSession.created_at.desc())).scalars().all()
    journal = db.execute(select(JournalEntry).where(
        JournalEntry.project_id == p.id, ~JournalEntry.archived).order_by(JournalEntry.created_at)).scalars().all()
    patterns = db.execute(select(ProjectPattern).where(ProjectPattern.project_id == p.id)).scalars().all()
    pattern_links_out: list[dict] = []
    if patterns:
        pat_ids = list({x.pattern_id for x in patterns})
        pat_rows = db.execute(select(Pattern).where(Pattern.id.in_(pat_ids))).scalars().all()
        pat_by_id = {pt.id: pt for pt in pat_rows}
        pat_media_ids = list({
            mid
            for pt in pat_rows
            for mid in (pt.primary_media_id, pt.pdf_media_id)
            if mid is not None
        })
        pat_media_map: dict[uuid.UUID, MediaAsset] = {}
        if pat_media_ids:
            for asset in db.execute(select(MediaAsset).where(MediaAsset.id.in_(pat_media_ids), ~MediaAsset.archived)).scalars().all():
                pat_media_map[asset.id] = asset
        for x in patterns:
            pt = pat_by_id.get(x.pattern_id)
            cover_asset = pat_media_map.get(pt.primary_media_id) if (pt and pt.primary_media_id) else None
            if cover_asset and cover_asset.kind != "image":
                legacy_pdf = cover_asset
                cover_asset = None
            else:
                legacy_pdf = None
            pdf_asset = (pat_media_map.get(pt.pdf_media_id) if (pt and pt.pdf_media_id) else None) or legacy_pdf
            pattern_links_out.append(ser(x, {
                "pattern_name": pt.name if pt else "",
                "project_type": pt.project_type if pt else "",
                "sizes": pt.sizes if pt else "",
                "recommended_usage": pt.recommended_usage if pt else "",
                "purchase_cost": float(pt.purchase_cost) if (pt and pt.purchase_cost is not None) else None,
                "url": pt.url if pt else "",
                "notes": pt.notes if pt else "",
                "primary_media_url": f"/api/v1/media/{cover_asset.id}/content?v=2&variant=thumb" if cover_asset else None,
                "pdf_media_url": f"/api/v1/media/{pdf_asset.id}/content" if pdf_asset else None,
                "pdf_original_name": pdf_asset.original_name if pdf_asset else None,
            }))
    snap = db.execute(select(ProjectCostSnapshot).where(
        ProjectCostSnapshot.project_id == p.id)).scalar_one_or_none()
    order_info = None
    order_client_name = None
    order_deadline = None
    link = db.execute(
        select(OrderProject).where(OrderProject.project_id == p.id)
    ).scalar_one_or_none()
    if link:
        order = db.get(Order, link.order_id)
        if order and order.user_id == user.id:
            order_info = {
                "id": str(order.id),
                "number": order.number,
                "quantity": order.quantity,
                "client_name": order.client_name,
                "contact": order.contact,
                "status": order.status,
                "deadline": order.deadline.isoformat() if order.deadline else None,
                "total_price": float(order.total_price) if order.total_price is not None else None,
                "prepayment": float(order.prepayment) if order.prepayment is not None else None,
                "balance_due": float(balance_due(order)) if order.total_price is not None else None,
                "currency": order.currency,
                "archived": bool(order.archived),
                "is_current": bool(link.is_current),
                "item_price": float(link.price) if link.price is not None else None,
                "projects_count": db.scalar(select(func.count()).select_from(OrderProject).where(
                    OrderProject.order_id == order.id)),
            }
            if not order.archived and order.status != "cancelled":
                order_client_name = order.client_name
                order_deadline = order.deadline.isoformat() if order.deadline else None
    proj_media_url = primary_media_url(db, p.primary_media_id)
    preloaded_media_urls = {p.primary_media_id: proj_media_url} if p.primary_media_id else {}
    proj_extra = {
        "primary_media_url": proj_media_url,
        "total_work_seconds": sum(elapsed_seconds(s) for s in sessions),
        "materials_count": len(pm_rows),
        "order_client_name": order_client_name,
        "order_deadline": order_deadline,
    }
    return {
        **ser(p, proj_extra),
        "materials": materials,
        "consumptions": [ser(c) for c in consumptions],
        "expenses": [ser(e) for e in expenses],
        "sessions": sessions_ser_bulk(
            db, user, sessions,
            preloaded_projects={p.id: p},
            preloaded_media_urls=preloaded_media_urls,
        ),
        "journal": [ser(j) for j in journal],
        "pattern_links": pattern_links_out,
        "cost_snapshot": ser(snap) if snap else None,
        "cost": projects_cost_bulk(
            db,
            user.id,
            [p],
            currency=user.settings.currency if user.settings else "KZT",
            preloaded_pms=pm_rows,
            preloaded_cons=consumptions,
            preloaded_sessions=sessions,
            preloaded_expenses=expenses,
            preloaded_patterns=patterns,
            preloaded_materials=mat_map,
            preloaded_reservations=proj_reservations,
            preloaded_batches=mat_batches,
        )[p.id],
        "order": order_info,
    }


@router.patch("/projects/{item_id}")
def patch_project(item_id: str, body: ProjectPatch, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    updates = body.model_dump(exclude_unset=True)
    if "status" in updates and updates["status"] and updates["status"] != p.status:
        change_status(db, user_id=user.id, project=p, new_status=updates["status"])
    for k, v in updates.items():
        if k == "status":
            continue
        if k == "name":
            if v is None or not str(v).strip():
                continue
            v = str(v).strip()
        if k == "primary_media_id":
            v = uq(v)
        if v is None and k in ("project_type", "size", "description", "notes", "tags", "archived"):
            continue
        setattr(p, k, v)
    if p.archived and p.archived_at is None:
        p.archived_at = datetime.now(UTC)
        for res in inv.active_reservations(db, user.id, p.id):
            inv.release_reservation(db, res)
    elif not p.archived and p.archived_at is not None:
        p.archived_at = None
    p.version += 1
    db.flush()
    if "hourly_rate" in updates or "planned_duration_seconds" in updates:
        refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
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
    mat_id = uq(body.material_id)
    if mat_id:
        mat = inv.get_material(db, user.id, mat_id)
        if "unit" in body.model_fields_set:
            inv.check_unit(mat, body.unit)
        body.unit = mat.base_unit
    incoming_qty = Decimal(body.planned_qty)
    temp_name = (body.temp_name or "").strip()
    now = datetime.now(UTC)
    if mat_id:
        existing = db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == p.id,
            ProjectMaterial.material_id == mat_id)).scalars().first()
        if existing:
            existing_qty = Decimal(existing.planned_qty or 0)
            created = inv.aware(existing.created_at)
            age_s = (now - created).total_seconds() if created else 999
            if existing_qty == 0 and incoming_qty > 0:
                existing.planned_qty = incoming_qty
                if body.planned_unit_cost is not None:
                    existing.planned_unit_cost = body.planned_unit_cost
                db.flush()
                refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
                db.commit()
                return ser(existing)
            if existing_qty == incoming_qty and 0 <= age_s <= 10:
                return ser(existing)
            raise err("duplicate_project_material",
                      "Этот материал уже есть в изделии — измените количество через «План»", 409)
    elif temp_name:
        needle = temp_name.lower()
        temps = db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == p.id,
            ProjectMaterial.material_id.is_(None))).scalars().all()
        for ex in temps:
            created = inv.aware(ex.created_at)
            age_s = (now - created).total_seconds() if created else 999
            if (ex.temp_name or "").strip().lower() == needle and 0 <= age_s <= 10:
                return ser(ex)
    pm = ProjectMaterial(
        user_id=user.id, project_id=p.id, material_id=mat_id,
        batch_id=uq(body.batch_id), cut_id=uq(body.cut_id), temp_name=temp_name,
        planned_qty=incoming_qty, unit=body.unit,
        planned_unit_cost=body.planned_unit_cost, comment=body.comment)
    db.add(pm)
    db.flush()
    inv.price_plan_by_stock(db, pm)
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return ser(pm)


@router.patch("/projects/{item_id}/materials/{pm_id}")
def patch_project_material(item_id: str, pm_id: str, body: ProjectMaterialIn,
                           db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pm = own(db, ProjectMaterial, user.id, pm_id, "Материал изделия")
    if pm.project_id != p.id:
        raise err("not_found", "Материал изделия не найден", 404)
    # Цена от склада зависит от количества: поправили только метры, значит её надо посчитать заново, а ручную оставить
    by_stock = pm.material_id and body.planned_unit_cost is not None and inv.same_cost(
        pm.planned_unit_cost, body.planned_unit_cost) and inv.same_cost(pm.planned_unit_cost, inv.plan_price(db, pm))
    old_qty = Decimal(pm.planned_qty or 0)
    if uq(body.material_id) and (uq(body.material_id) != pm.material_id or body.unit != pm.unit):
        inv.check_unit(inv.get_material(db, user.id, uq(body.material_id)), body.unit)
    for k, v in body.model_dump().items():
        if v is not None or k in ("material_id", "batch_id", "cut_id", "planned_unit_cost"):
            if k in ("material_id", "batch_id", "cut_id"):
                v = uq(v)
            setattr(pm, k, v)
    if Decimal(pm.planned_qty or 0) < old_qty:
        release_surplus(db, p, pm)
    if pm.material_id and not pm.batch_id and (by_stock or pm.planned_unit_cost is None):
        pm.planned_unit_cost = inv.plan_price(db, pm) or pm.planned_unit_cost
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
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
            StockReservation.project_material_id == pm.id)).scalars().all():
        if res.status == "active":
            inv.release_reservation(db, res)
        res.project_material_id = None
    to_revert = list(db.execute(select(MaterialConsumption).where(
        MaterialConsumption.project_material_id == pm.id)).scalars().all())
    if pm.material_id:
        other_pm = db.execute(select(ProjectMaterial.id).where(
            ProjectMaterial.project_id == p.id,
            ProjectMaterial.material_id == pm.material_id,
            ProjectMaterial.id != pm.id)).first()
        if not other_pm:
            legacy = db.execute(select(MaterialConsumption).where(
                MaterialConsumption.project_id == p.id,
                MaterialConsumption.material_id == pm.material_id,
                MaterialConsumption.project_material_id.is_(None))).scalars().all()
            to_revert.extend(legacy)
    for cons in to_revert:
        qty = Decimal(cons.actual_qty or 0)
        if cons.material_id and qty > 0:
            inv.add_movement(
                db, user_id=user.id, material_id=cons.material_id, type_="return", qty=qty,
                unit=cons.unit, batch_id=cons.batch_id, cut_id=cons.cut_id, project_id=p.id,
                unit_cost=cons.unit_cost_snapshot, currency=cons.currency or "KZT",
                comment="Возврат при удалении материала из изделия")
            if cons.cut_id and cons.unit == "m":
                cut = db.get(FabricCut, cons.cut_id)
                if cut and cut.user_id == user.id:
                    add_mm = int((qty * 1000).to_integral_value())
                    cut.remaining_length_mm = min(cut.length_mm, cut.remaining_length_mm + add_mm)
                    if cut.remaining_length_mm > 0:
                        cut.status = "active"
                    cut.version += 1
            cons_batch = db.get(MaterialBatch, cons.batch_id) if cons.batch_id else None
            if cons.cut_id:
                inv.sync_batch_cuts(db, cons_batch)
            else:  # резали из нескольких отрезов, возвращаем в них же
                inv.level_cuts(db, cons_batch, qty, cons.unit)
        db.delete(cons)
    db.flush()
    db.delete(pm)
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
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
    db.flush()
    mark_started(db, p)
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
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
    if body.currency and body.currency != own_currency(user):
        raise err("invalid_currency", "Расход записывается в валюте мастерской: курсов в приложении нет")
    e = ProjectExpense(user_id=user.id, project_id=p.id, name=body.name.strip(),
                       amount=Decimal(body.amount), currency=body.currency or own_currency(user), comment=body.comment)
    db.add(e)
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return ser(e)


@router.patch("/projects/{item_id}/expenses/{exp_id}")
def patch_expense(item_id: str, exp_id: str, body: ExpensePatch, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    e = own(db, ProjectExpense, user.id, exp_id, "Расход")
    if e.project_id != p.id or e.archived:
        raise err("not_found", "Расход не найден", 404)
    if e.order_id:
        raise err("piecework_expense", "Сдельная оплата меняется в заказе", 409)
    updates = body.model_dump(exclude_unset=True)
    if "name" in updates:
        nm = (updates["name"] or "").strip()
        if not nm:
            raise err("invalid_expense", "Укажите название расхода", 400)
        e.name = nm
    if "amount" in updates and updates["amount"] is not None:
        e.amount = Decimal(updates["amount"])
    if updates.get("currency"):
        e.currency = str(updates["currency"]).strip()[:8]
    if "comment" in updates:
        e.comment = "" if updates["comment"] is None else str(updates["comment"])
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return ser(e)


@router.delete("/projects/{item_id}/expenses/{exp_id}")
def delete_expense(item_id: str, exp_id: str, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    e = own(db, ProjectExpense, user.id, exp_id, "Расход")
    if e.project_id != p.id:
        raise err("not_found", "Расход не найден", 404)
    if e.order_id:
        raise err("piecework_expense", "Сдельная оплата меняется в заказе", 409)
    e.archived = True
    e.archived_at = datetime.now(UTC)
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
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
                     consumptions=[c.model_dump() for c in body.consumptions], preview=body.preview)
    if body.preview:
        materials = project_cost(db, user.id, p)["fact_materials"]
        db.rollback()
        return {"materials": materials}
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
    rows = db.execute(select(JournalEntry).where(JournalEntry.project_id == p.id, ~JournalEntry.archived)
                      .order_by(JournalEntry.created_at)).scalars().all()
    return [ser(r) for r in rows]


@router.patch("/projects/{item_id}/journal/{entry_id}")
def patch_journal(item_id: str, entry_id: str, body: JournalPatch, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    entry = own(db, JournalEntry, user.id, entry_id, "Запись дневника")
    if entry.project_id != p.id or entry.archived:
        raise err("not_found", "Запись дневника не найдена", 404)
    updates = body.model_dump(exclude_unset=True)
    if "text" in updates:
        entry.text = "" if updates["text"] is None else str(updates["text"])
    if updates.get("kind"):
        entry.kind = str(updates["kind"]).strip()[:32]
    if "media_ids" in updates:
        entry.media_ids = [str(uq(x)) for x in (updates["media_ids"] or []) if uq(x)]
    if "stage_id" in updates:
        entry.stage_id = uq(updates["stage_id"])
    db.commit()
    return ser(entry)


@router.delete("/projects/{item_id}/journal/{entry_id}")
def delete_journal(item_id: str, entry_id: str, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    entry = own(db, JournalEntry, user.id, entry_id, "Запись дневника")
    if entry.project_id != p.id:
        raise err("not_found", "Запись дневника не найдена", 404)
    entry.archived = True
    entry.archived_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}


@router.post("/projects/{item_id}/patterns")
def link_pattern(item_id: str, body: dict, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    pattern = own(db, Pattern, user.id, body.get("pattern_id"), "Выкройка")
    link = ProjectPattern(user_id=user.id, project_id=p.id, pattern_id=pattern.id,
                          cost_share=Decimal(str(body["cost_share"])) if body.get("cost_share") is not None else None)
    db.add(link)
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return ser(link)


@router.patch("/projects/{item_id}/patterns/{link_id}")
def patch_project_pattern(item_id: str, link_id: str, body: ProjectPatternSharePatch,
                          db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    link = own(db, ProjectPattern, user.id, link_id, "Привязка выкройки")
    if link.project_id != p.id:
        raise err("not_found", "Привязка выкройки не найдена", 404)
    link.cost_share = body.cost_share
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return ser(link)


@router.delete("/projects/{item_id}/patterns/{link_id}")
def unlink_pattern(item_id: str, link_id: str, db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    p = get_project(db, user.id, uq(item_id))
    link = own(db, ProjectPattern, user.id, link_id, "Привязка выкройки")
    if link.project_id != p.id:
        raise err("not_found", "Привязка выкройки не найдена", 404)
    db.delete(link)
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- orders
ORDER_STATUSES = {
    "new", "confirmed", "waiting_materials", "in_work", "ready", "issued", "cancelled",
}


def order_project_links(db: Session, order_id) -> list[OrderProject]:
    return db.execute(select(OrderProject).where(
        OrderProject.order_id == order_id).order_by(
        OrderProject.sort_order, OrderProject.created_at)).scalars().all()


def orders_extra_bulk(
    db: Session,
    user: User,
    orders: list[Order],
    *,
    preloaded_projects: dict[uuid.UUID, Project] | None = None,
    preloaded_snaps: dict[uuid.UUID, ProjectCostSnapshot] | None = None,
    preloaded_sessions: list[WorkSession] | None = None,
    preloaded_materials: dict[uuid.UUID, Material] | None = None,
    preloaded_links: list[OrderProject] | None = None,
    preloaded_cost_map: dict[uuid.UUID, dict] | None = None,
    preloaded_batches: list[MaterialBatch] | None = None,
    preloaded_reservations: list[StockReservation] | None = None,
    include_media: bool = True,
    include_clients: bool = True,
) -> dict[uuid.UUID, dict]:
    if not orders:
        return {}
    order_ids = [o.id for o in orders]
    order_id_set = set(order_ids)
    links_by_order: dict[uuid.UUID, list[OrderProject]] = defaultdict(list)
    proj_ids: list[uuid.UUID] = []
    seen_proj: set[uuid.UUID] = set()
    if preloaded_links is not None:
        for link in preloaded_links:
            if link.order_id in order_id_set:
                links_by_order[link.order_id].append(link)
                if link.project_id not in seen_proj:
                    seen_proj.add(link.project_id)
                    proj_ids.append(link.project_id)
    else:
        for chunk in _chunked(order_ids, 400):
            for link in db.execute(
                select(OrderProject)
                .where(OrderProject.order_id.in_(chunk))
                .order_by(OrderProject.sort_order, OrderProject.created_at)
            ).scalars().all():
                links_by_order[link.order_id].append(link)
                if link.project_id not in seen_proj:
                    seen_proj.add(link.project_id)
                    proj_ids.append(link.project_id)

    proj_map: dict[uuid.UUID, Project] = {}
    snap_map: dict[uuid.UUID, ProjectCostSnapshot] = {}
    if preloaded_projects is not None:
        for pid in proj_ids:
            if pid in preloaded_projects:
                proj_map[pid] = preloaded_projects[pid]
    else:
        for chunk in _chunked(proj_ids, 400):
            for p in db.execute(
                select(Project).where(Project.id.in_(chunk), Project.user_id == user.id)
            ).scalars().all():
                proj_map[p.id] = p
    if preloaded_snaps is not None:
        for pid in proj_ids:
            if pid in preloaded_snaps:
                snap_map[pid] = preloaded_snaps[pid]
    else:
        for chunk in _chunked(proj_ids, 400):
            for s in db.execute(
                select(ProjectCostSnapshot).where(ProjectCostSnapshot.project_id.in_(chunk))
            ).scalars().all():
                snap_map[s.project_id] = s

    if preloaded_cost_map is not None and all(pid in preloaded_cost_map for pid in proj_map):
        cost_map = preloaded_cost_map
    else:
        cost_map = (
            projects_cost_bulk(
                db,
                user.id,
                list(proj_map.values()),
                currency=user.settings.currency if user.settings else "KZT",
                preloaded_sessions=preloaded_sessions,
                preloaded_materials=preloaded_materials,
                preloaded_batches=preloaded_batches,
                preloaded_reservations=preloaded_reservations,
            )
            if proj_map else {}
        )

    client_has_meas_map: dict[uuid.UUID, bool] = {}
    if include_clients:
        client_ids = list({o.client_id for o in orders if o.client_id is not None})
        if client_ids:
            for chunk in _chunked(client_ids, 400):
                for cid, meas in db.execute(
                    select(Client.id, Client.measurements).where(Client.id.in_(chunk), Client.user_id == user.id)
                ).all():
                    client_has_meas_map[cid] = bool(meas and any(str(v).strip() for v in meas.values() if v is not None))

    existing_media: set[uuid.UUID] = set()
    if include_media and proj_map:
        media_ids = list({p.primary_media_id for p in proj_map.values() if p.primary_media_id})
        for chunk in _chunked(media_ids, 400):
            existing_media.update(
                db.execute(select(MediaAsset.id).where(MediaAsset.id.in_(chunk), ~MediaAsset.archived)).scalars().all()
            )

    payments_by_order: dict[uuid.UUID, list[dict]] = defaultdict(list)
    visits_by_order: dict[uuid.UUID, list[dict]] = defaultdict(list)
    for chunk in _chunked(order_ids, 400) if include_clients else ():
        for pay in db.execute(select(OrderPayment).where(OrderPayment.order_id.in_(chunk))
                              .order_by(OrderPayment.paid_at, OrderPayment.created_at)).scalars().all():
            payments_by_order[pay.order_id].append(ser(pay))
        for v in db.execute(select(OrderVisit).where(OrderVisit.order_id.in_(chunk))
                            .order_by(OrderVisit.starts_at)).scalars().all():
            visits_by_order[v.order_id].append(ser(v))

    out: dict[uuid.UUID, dict] = {}
    for o in orders:
        extra: dict = {
            "project_id": None, "current_project_id": None,
            "project_name": None, "project_status": None,
            "project_ids": [], "projects": [],
            "balance_due": None, "planned_cost": None, "actual_cost": None,
            "profit": None, "profit_basis": None, "has_unknown_costs": False,
            "client_has_measurements": client_has_meas_map.get(o.client_id, False) if o.client_id else False,
            "payments": payments_by_order.get(o.id, []), "visits": visits_by_order.get(o.id, []),
        }
        extra["assignee_due"] = float(money(piecework_due(o)))
        if o.total_price is not None:
            extra["balance_due"] = float(money(balance_due(o)))
        links = links_by_order.get(o.id, [])
        planned_total = Decimal(0)
        actual_total = Decimal(0)
        all_snapshot = bool(links)
        planned_labor_missing = False
        planned_labor_missing_project_ids: list[str] = []
        for link in links:
            p = proj_map.get(link.project_id)
            if not p:
                all_snapshot = False
                continue
            cost = cost_map[p.id]
            snap = snap_map.get(p.id)
            planned = Decimal(str(cost["planned_total"]))
            from_plan = cost["labor_from_plan"] or cost["materials_from_plan"]
            actual = Decimal(snap.total_cost) if snap and not from_plan else Decimal(str(cost["actual_total"]))
            planned_total += planned
            actual_total += actual
            # Изделие вернули в работу: снимок остался, но прибыль снова плановая
            if not snap or p.status not in ("completed", "cancelled", "archived"):
                all_snapshot = False
            if p.status not in ("completed", "cancelled", "archived") and cost.get("planned_duration_seconds") is None:
                planned_labor_missing = True
                planned_labor_missing_project_ids.append(str(p.id))
            extra["projects"].append({
                "id": str(p.id), "project_id": str(p.id), "name": p.name, "status": p.status,
                "is_current": bool(link.is_current), "sort_order": link.sort_order,
                "price": float(link.price) if link.price is not None else None, "quantity": link.quantity,
                "planned_cost": float(money(planned)), "actual_cost": float(money(actual)),
                "has_snapshot": snap is not None,
                "primary_media_url": (
                    f"/api/v1/media/{p.primary_media_id}/content?v=2&variant=thumb"
                    if include_media and p.primary_media_id and p.primary_media_id in existing_media
                    else None
                ),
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
            if o.total_price is not None and o.status != "cancelled":
                basis_total = actual_total if all_snapshot else planned_total
                extra["profit"] = float(money(Decimal(o.total_price) - basis_total))
                extra["profit_basis"] = "snapshot" if all_snapshot else "planned"
        extra["planned_labor_is_actual_only"] = bool(
            extra["profit_basis"] == "planned" and planned_labor_missing
        )
        extra["planned_labor_missing_project_ids"] = (
            planned_labor_missing_project_ids if extra["planned_labor_is_actual_only"] else []
        )
        out[o.id] = extra
    return out


def order_extra(db: Session, user: User, o: Order) -> dict:
    return orders_extra_bulk(db, user, [o])[o.id]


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
        raise err("prepayment_exceeds_price", "Оплачено больше, чем цена заказа", 400)
    currency = (data.get("currency") or own_currency(user)).upper()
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
        "quantity": data.get("quantity") or 1,
        "address": (data.get("address") or "").strip(),
        "assignee": (data.get("assignee") or "").strip(),
        "assignee_rate": data.get("assignee_rate"),
        "windows": [w for w in data.get("windows") or [] if w["name"].strip() or w["width"] or w["height"]],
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
        if taken := db.execute(stmt).scalar_one_or_none():
            other = db.get(Order, taken.order_id)
            if other.archived and other.status != "issued":  # тот заказ в корзине, изделие свободно
                db.delete(taken)
                db.flush()
                continue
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
                        ids: list[uuid.UUID], current_id, prices: dict | None = None,
                        quantities: dict | None = None) -> None:
    prices = {**{x.project_id: x.price for x in order_project_links(db, order.id)}, **(prices or {})}
    quantities = {**{x.project_id: x.quantity for x in order_project_links(db, order.id)}, **(quantities or {})}
    for link in order_project_links(db, order.id):
        db.delete(link)
    db.flush()
    for idx, pid in enumerate(ids):
        db.add(OrderProject(
            user_id=user.id, order_id=order.id, project_id=pid,
            sort_order=idx, is_current=(pid == current_id), price=prices.get(pid),
            quantity=quantities.get(pid)))
    db.flush()
    sync_status(db, order)


def save_piecework(db: Session, user: User, o: Order) -> None:
    for p in sync_piecework(db, o):
        refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)


def user_tz(user: User) -> ZoneInfo:
    try:
        return ZoneInfo((user.settings.timezone if user.settings else "") or "Asia/Almaty")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Asia/Almaty")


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
    flt = (request.query_params.get("filter") or "").strip().lower()
    rows = db.execute(stmt.order_by(Order.created_at.desc())).scalars().all()
    if q:
        rows = [o for o in rows if q in o.client_name.lower()
                or contact_matches(q, o.contact) or q in (o.description or "").lower()
                or q in (o.notes or "").lower() or q in (o.address or "").lower() or q in (o.assignee or "").lower()
                or q.lstrip("№# ") == str(o.number)]
    precomputed_extras: dict[uuid.UUID, dict] | None = None
    active_statuses = ("new", "confirmed", "waiting_materials", "in_work", "ready")
    if flt == "overdue":
        rows = [o for o in rows if is_overdue(o)]
    elif flt == "debt":
        rows = [o for o in rows if (balance_due(o) or 0) > 0]
    elif flt == "issued_debt":
        rows = [o for o in rows if o.status == "issued" and (balance_due(o) or 0) > 0]
    elif flt in ("today", "week"):
        # Сдача или примерка в этот день по часам устройства, как их показывает экран; порядок по ближайшему событию
        try:
            tz = ZoneInfo(request.query_params["tz"])
        except (KeyError, ZoneInfoNotFoundError, ValueError, OSError):
            tz = user_tz(user)
        now = datetime.now(tz)
        today = now.date()
        last = today + timedelta(days=0 if flt == "today" else 6)
        events: dict[uuid.UUID, list[datetime]] = defaultdict(list)
        for v in db.execute(select(OrderVisit).where(OrderVisit.user_id == user.id, ~OrderVisit.done)).scalars().all():
            events[v.order_id].append(inv.aware(v.starts_at))
        nearest = {}
        for o in rows:
            days = [*events[o.id], *([inv.aware(o.deadline)] if o.deadline else [])]
            hits = [d for d in days if today <= d.astimezone(tz).date() <= last]
            if o.status in active_statuses and hits:
                nearest[o.id] = min(hits)
            elif o.status == "issued" and (ahead := [d for d in events[o.id]
                                                     if d >= now and d.astimezone(tz).date() <= last]):
                # Отдали, а монтаж ещё впереди
                nearest[o.id] = min(ahead)
            elif is_overdue(o):
                # Просроченное всё ещё надо сшить, в плане оно первым
                nearest[o.id] = inv.aware(o.deadline)
        rows = sorted((o for o in rows if o.id in nearest), key=lambda o: nearest[o.id])
    elif flt in ("unplanned", "unlinked"):
        rows = [o for o in rows if not o.archived and o.status in active_statuses]
        precomputed_extras = orders_extra_bulk(db, user, rows)
        if flt == "unlinked":
            rows = [o for o in rows if len(precomputed_extras[o.id].get("project_ids") or []) == 0]
        else:
            rows = [
                o for o in rows
                if not (
                    precomputed_extras[o.id]["profit_basis"] == "snapshot"
                    or (precomputed_extras[o.id]["planned_cost"] or 0) > 0
                )
            ]
    sort = request.query_params.get("sort") or "created_desc"
    if sort == "deadline" and flt not in ("today", "week"):
        rows.sort(
            key=lambda o: (
                o.status in ("issued", "cancelled"),
                o.deadline is None,
                inv.aware(o.deadline) if o.deadline is not None else datetime.max.replace(tzinfo=UTC),
            )
        )
    if q:
        # Набрали номер: этот заказ первым, совпадения по телефону ниже
        rows.sort(key=lambda o: q.lstrip("№# ") != str(o.number))
    page, size = page_params(request)
    sliced = rows[(page - 1) * size: page * size]
    extras_map = precomputed_extras if precomputed_extras is not None else orders_extra_bulk(db, user, sliced)
    out = [ser(o, extras_map[o.id]) for o in sliced]
    return paginate(request, out, len(rows))


def _find_or_create_client(db: Session, user_id: uuid.UUID, name: str, contact: str = "") -> Client:
    clean_name = name.strip()
    target_key = clean_name.casefold()
    clients = db.execute(
        select(Client).where(Client.user_id == user_id, ~Client.archived)
    ).scalars().all()
    existing = next((c for c in clients if c.name.strip().casefold() == target_key), None)
    if existing:
        if not existing.contact and contact.strip():
            existing.contact = contact.strip()
        return existing
    c = Client(user_id=user_id, name=clean_name, contact=contact.strip())
    db.add(c)
    db.flush()
    return c


def _client_orders_payload(db: Session, user_id: uuid.UUID, c: Client) -> list[dict]:
    target_key = c.name.strip().casefold()
    candidates = db.execute(
        select(Order)
        .where(
            Order.user_id == user_id,
            (Order.client_id == c.id) | Order.client_id.is_(None),
        )
        .order_by(Order.created_at.desc())
    ).scalars().all()
    rows = [
        o for o in candidates
        if o.client_id == c.id or o.client_name.strip().casefold() == target_key
    ]
    out = []
    for o in rows:
        bal = float(money(balance_due(o))) if o.total_price is not None else None
        out.append({
            "id": str(o.id),
            "status": o.status,
            "description": o.description,
            "deadline": o.deadline.isoformat() if o.deadline else None,
            "total_price": float(o.total_price) if o.total_price is not None else None,
            "prepayment": float(o.prepayment) if o.prepayment is not None else None,
            "balance_due": bal,
            "currency": o.currency,
            "archived": bool(o.archived),
            "created_at": o.created_at.isoformat() if o.created_at else None,
        })
    return out


def _client_detail_payload(db: Session, user_id: uuid.UUID, c: Client) -> dict:
    orders = _client_orders_payload(db, user_id, c)
    meas = c.measurements or {}
    return ser(c, {
        "has_measurements": bool(any(str(v).strip() for v in meas.values() if v is not None)),
        "orders": orders,
        "orders_count": len(orders),
    })


@router.post("/orders")
def create_order(body: OrderIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    payload = body.model_dump()
    if db.info.get("staff"):
        payload["assignee_rate"] = None
    data = validate_order(db, user, payload)
    project_ids, current_id = resolve_order_projects(
        db, user, payload, current_explicit="current_project_id" in payload)
    if body.client_id:
        client_obj = own(db, Client, user.id, body.client_id, "Клиент")
    else:
        client_obj = _find_or_create_client(db, user.id, data["client_name"], data["contact"])
    paid = data.pop("prepayment") or Decimal(0)
    o = Order(user_id=user.id, number=next_number(db, user.id), client_id=client_obj.id, archived=bool(body.archived), **data)
    db.add(o)
    db.flush()
    if paid:
        add_payment(db, o, paid, method=body.payment_method, note="Предоплата")
    sync_order_projects(db, user, o, project_ids, current_id, body.project_prices, body.project_quantities)
    save_piecework(db, user, o)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise err("order_for_project_exists", "У этого изделия уже есть заказ", 409)
    return ser(o, order_extra(db, user, o))


@router.post("/orders/{item_id}/repeat")
def repeat_order(item_id: str, body: OrderPatch | None = None, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    """Такой же заказ тому же клиенту: изделия копируются с материалами, деньги, срок и встречи нет.

    С телом сразу применяет правки из формы, изделия в нём названы по исходному заказу.
    """
    src = own(db, Order, user.id, item_id, "Заказ")
    o = Order(user_id=user.id, number=next_number(db, user.id), status="new", **{
        k: getattr(src, k) for k in ("client_id", "client_name", "contact", "description", "total_price", "currency",
                                     "notes", "quantity", "address", "assignee", "assignee_rate", "windows")})
    db.add(o)
    db.flush()
    wanted = None if body is None or body.project_ids is None else {str(x) for x in body.project_ids}
    copies, prices, quantities = {}, {}, {}
    for link in order_project_links(db, src.id):
        if wanted is not None and str(link.project_id) not in wanted:
            continue
        p = get_project(db, user.id, link.project_id)
        copy = duplicate_project(db, user_id=user.id, project=p)
        copy.name = p.name
        copies[str(p.id)] = copy.id
        prices[copy.id] = link.price
        quantities[copy.id] = link.quantity
    ids = list(copies.values())
    sync_order_projects(db, user, o, ids, ids[0] if ids else None, prices, quantities)
    if body is not None:
        if "total_price" in body.model_fields_set:
            o.total_price = body.total_price
        swap = {"project_prices": {copies.get(str(k), k): v for k, v in body.project_prices.items()},
                "project_quantities": {copies.get(str(k), k): v for k, v in body.project_quantities.items()}}
        if body.project_ids is not None:
            swap["project_ids"] = [str(copies.get(str(x), x)) for x in body.project_ids]
        if body.current_project_id:
            swap["current_project_id"] = str(copies.get(str(body.current_project_id), body.current_project_id))
        return patch_order(str(o.id), body.model_copy(update=swap), db, user)
    save_piecework(db, user, o)
    db.commit()
    return ser(o, order_extra(db, user, o))


def _orders_badge_summary(db: Session, user_id: uuid.UUID) -> dict:
    now = datetime.now(UTC)
    rows = db.execute(
        select(Order).where(
            Order.user_id == user_id,
            ~Order.archived,
            Order.status.in_(("new", "confirmed", "waiting_materials", "in_work", "ready")),
        )
    ).scalars().all()
    return {"active": len(rows), "overdue": sum(1 for o in rows if is_overdue(o, now))}


@router.get("/orders/summary")
def orders_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _orders_badge_summary(db, user.id)


@router.get("/orders/{item_id}")
def get_order_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    return ser(o, order_extra(db, user, o))


@router.patch("/orders/{item_id}")
def patch_order(item_id: str, body: OrderPatch, db: Session = Depends(get_db),
                user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    updates = body.model_dump(exclude_unset=True)
    if db.info.get("staff"):
        updates.pop("assignee_rate", None)
        updates.pop("archived", None)  # удаляет заказы только владелец
    if updates.get("status") is None:
        updates.pop("status", None)
    merged = {**{c.name: getattr(o, c.name) for c in o.__table__.columns}, **updates}
    data = validate_order(db, user, merged, current_id=o.id)
    links = order_project_links(db, o.id)
    existing_current = next((link.project_id for link in links if link.is_current), None)
    project_ids, current_id = resolve_order_projects(
        db, user, updates, current_order_id=o.id,
        existing_ids=[link.project_id for link in links],
        existing_current=existing_current,
        current_explicit="current_project_id" in updates)
    # Прежние клиенты и офлайн-очередь присылают итог, в историю попадает разница
    paid_diff = (data.pop("prepayment") or Decimal(0)) - Decimal(o.prepayment or 0)
    cancelling = data["status"] == "cancelled" and o.status != "cancelled"
    issuing = data["status"] == "issued" and o.status != "issued"
    reviving = o.status == "cancelled" and data["status"] != "cancelled"
    reopening = o.status == "issued" and data["status"] == "in_work"
    if o.assignee_paid and data["assignee"].casefold() != o.assignee.casefold():
        raise err("piecework_paid", f"Уже отмечена выплата: {o.assignee}. Сначала отмените её в «Сдельной оплате»", 409)
    factor = Decimal(data["quantity"]) / Decimal(o.quantity or 1)
    if o.address and data["address"] != o.address:
        # Адрес поменяли: иначе в уже записанный выезд уедут по старому
        for v in db.execute(select(OrderVisit).where(OrderVisit.order_id == o.id, ~OrderVisit.done)).scalars().all():
            v.note = v.note.replace(o.address, data["address"]).strip()
    if issuing and body.drop_visits:
        db.execute(delete(OrderVisit).where(OrderVisit.order_id == o.id, OrderVisit.id.in_(body.drop_visits)))
    if o.total_price is not None and data["total_price"] != o.total_price:
        # След для владельца: цену мог снизить помощник, а деньги взять по прежней
        staff = db.info.get("staff")
        o.price_log = [*(o.price_log or []), {
            "at": datetime.now(UTC).isoformat(), "author": (staff.display_name or staff.username) if staff else "",
            "old": float(o.total_price), "new": None if data["total_price"] is None else float(data["total_price"])}]
    for k, v in data.items():
        setattr(o, k, v)
    if paid_diff and "prepayment" in updates:
        add_payment(db, o, paid_diff, method=body.payment_method)
    if o.status == "cancelled" and body.refund and o.prepayment:
        refund_all(db, o)
    if "client_id" in updates:
        if updates["client_id"]:
            cobj = own(db, Client, user.id, updates["client_id"], "Клиент")
            o.client_id = cobj.id
        else:  # имя ввели руками: ищем такого клиента или заводим, как при создании заказа
            o.client_id = _find_or_create_client(db, user.id, data["client_name"], data["contact"]).id
    elif o.client_id is None and data["client_name"]:
        o.client_id = _find_or_create_client(db, user.id, data["client_name"], data["contact"]).id
    if updates.get("archived") is not None:
        o.archived = body.archived
        o.archived_at = datetime.now(UTC) if o.archived else None
    o.version += 1
    if reviving:
        for pid in project_ids:
            p = get_project(db, user.id, pid)
            if p.status == "cancelled":
                change_status(db, user_id=user.id, project=p, new_status="idea")
    if reopening:
        for pid in project_ids:
            p = get_project(db, user.id, pid)
            if p.status == "completed":
                change_status(db, user_id=user.id, project=p, new_status="in_progress")
    sync_order_projects(db, user, o, project_ids, current_id, body.project_prices, body.project_quantities)
    if body.scale_projects and factor != 1:
        for pid in project_ids:
            scale_plan(db, get_project(db, user.id, pid), factor)
    if issuing and body.complete_projects:
        for pid in project_ids:
            p = get_project(db, user.id, pid)
            if p.status not in ("completed", "cancelled", "archived"):
                complete_project(db, user_id=user.id, project=p, consumptions=[
                    {"material_id": r.material_id, "actual_qty": r.qty, "unit": r.unit, "batch_id": r.batch_id,
                     "cut_id": r.cut_id, "project_material_id": r.project_material_id}
                    for r in inv.active_reservations(db, user.id, pid)])
    if cancelling and body.cancel_projects:
        for pid in project_ids:
            p = get_project(db, user.id, pid)
            if p.status not in ("completed", "cancelled", "archived"):
                change_status(db, user_id=user.id, project=p, new_status="cancelled")
    save_piecework(db, user, o)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise err("order_for_project_exists", "У этого изделия уже есть заказ", 409)
    return ser(o, order_extra(db, user, o))


@router.get("/piecework")
def piecework_report(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Кому сколько за сдельную работу: к выплате за готовые и выданные заказы, отдельно то, что ещё шьётся."""
    people: dict[str, dict] = {}
    for o in db.execute(select(Order).where(Order.user_id == user.id, Order.assignee != "", or_(
            Order.assignee_rate > 0, Order.assignee_paid > 0)).order_by(Order.created_at.desc())).scalars().all():
        due, paid = piecework_due(o), Decimal(o.assignee_paid or 0)
        if o.archived and o.status != "issued" and not paid:
            continue  # заказ в корзине, работу не сделали
        finished = o.status in ("ready", "issued", "cancelled")
        x = people.setdefault((o.assignee.strip().casefold(), o.currency), {
            "name": o.assignee.strip(), "currency": o.currency, "unpaid": Decimal(0), "in_work": Decimal(0),
            "paid": Decimal(0), "orders": []})
        x["paid"] += paid
        x["unpaid" if finished else "in_work"] += due - paid
        x["orders"].append({
            "id": str(o.id), "number": o.number, "client_name": o.client_name, "description": o.description,
            "status": o.status, "quantity": o.quantity, "rate": float(o.assignee_rate or 0), "due": float(money(due)),
            "paid": float(money(paid)), "paid_at": o.assignee_payouts[-1]["at"] if o.assignee_payouts else None,
            "last_paid": o.assignee_payouts[-1]["amount"] if o.assignee_payouts else float(money(paid)),
            "can_pay": finished and due > paid})
    return [{**x, **{k: float(money(x[k])) for k in ("unpaid", "in_work", "paid")}}
            for x in sorted(people.values(), key=lambda x: (-x["unpaid"], x["name"]))]


@router.post("/piecework/pay")
def pay_piecework(body: PieceworkPayIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    for order_id in dict.fromkeys(body.order_ids):
        o = own(db, Order, user.id, order_id, "Заказ")
        if not body.undo and o.status not in ("ready", "issued"):
            raise err("piecework_not_ready", f"Заказ №{o.number} ещё не готов", 409)
        payouts, paid = list(o.assignee_payouts or []), Decimal(o.assignee_paid or 0)
        if body.undo:
            # Отменяем только последнюю выплату, прежние остаются
            o.assignee_paid = paid - Decimal(str(payouts.pop()["amount"])) if payouts else Decimal(0)
        elif piecework_due(o) > paid:
            payouts.append({"at": datetime.now(UTC).isoformat(), "amount": float(piecework_due(o) - paid)})
            o.assignee_paid = piecework_due(o)
        o.assignee_payouts = payouts
        save_piecework(db, user, o)
    db.commit()
    return piecework_report(db=db, user=user)


@router.post("/orders/{item_id}/payments")
def create_order_payment(item_id: str, body: OrderPaymentIn, db: Session = Depends(get_db),
                         user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    if not body.amount:
        raise err("invalid_payment", "Укажите сумму", 400)
    add_payment(db, o, body.amount, method=body.method, note=body.note.strip(), paid_at=body.paid_at)
    o.version += 1
    db.commit()
    return ser(o, order_extra(db, user, o))


@router.put("/orders/{item_id}/payments/{payment_id}/method")
def set_order_payment_method(item_id: str, payment_id: str, body: PaymentMethodIn, db: Session = Depends(get_db),
                             user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    pay = own(db, OrderPayment, user.id, payment_id, "Оплата")
    if pay.order_id != o.id:
        raise err("not_found", "Оплата не найдена", 404)
    pay.method = body.method
    db.commit()
    return ser(o, order_extra(db, user, o))


@router.delete("/orders/{item_id}/payments/{payment_id}")
def delete_order_payment(item_id: str, payment_id: str, db: Session = Depends(get_db),
                         user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    pay = own(db, OrderPayment, user.id, payment_id, "Оплата")
    if pay.order_id != o.id:
        raise err("not_found", "Оплата не найдена", 404)
    left = Decimal(o.prepayment or 0) - Decimal(pay.amount)
    if left < 0 or (o.total_price is not None and left > Decimal(o.total_price)):
        raise err("invalid_payment", "Без этой записи суммы не сойдутся. Сначала удалите связанную оплату или возврат", 409)
    o.prepayment = left
    o.version += 1
    db.delete(pay)
    db.commit()
    return ser(o, order_extra(db, user, o))


@router.post("/orders/{item_id}/visits")
def create_order_visit(item_id: str, body: OrderVisitIn, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    o = own(db, Order, user.id, item_id, "Заказ")
    db.add(OrderVisit(user_id=user.id, order_id=o.id, title=body.title.strip() or "Примерка",
                      starts_at=inv.aware(body.starts_at), note=body.note.strip(), done=body.done))
    db.commit()
    return ser(o, order_extra(db, user, o))


def own_visit(db: Session, user: User, order_id: str, visit_id: str) -> tuple[Order, OrderVisit]:
    o = own(db, Order, user.id, order_id, "Заказ")
    v = own(db, OrderVisit, user.id, visit_id, "Запись")
    if v.order_id != o.id:
        raise err("not_found", "Запись не найдена", 404)
    return o, v


@router.put("/orders/{item_id}/visits/{visit_id}")
def update_order_visit(item_id: str, visit_id: str, body: OrderVisitIn, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    o, v = own_visit(db, user, item_id, visit_id)
    v.title = body.title.strip() or "Примерка"
    v.starts_at = inv.aware(body.starts_at)
    v.note = body.note.strip()
    v.done = body.done
    db.commit()
    return ser(o, order_extra(db, user, o))


@router.delete("/orders/{item_id}/visits/{visit_id}")
def delete_order_visit(item_id: str, visit_id: str, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    o, v = own_visit(db, user, item_id, visit_id)
    db.delete(v)
    db.commit()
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
    o.archived_at = datetime.now(UTC)
    o.version += 1
    db.commit()
    return ser(o, order_extra(db, user, o))


# ---------------------------------------------------------------- clients
@router.get("/clients")
def list_clients(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(
        select(Client).where(Client.user_id == user.id, ~Client.archived).order_by(Client.name)
    ).scalars().all()
    q = (request.query_params.get("q") or "").strip().lower()
    if q:
        rows = [c for c in rows if q in c.name.lower() or contact_matches(q, c.contact)]
    if not rows:
        return []
    orders = db.execute(
        select(Order.client_id, Order.status, Order.total_price, Order.archived, Order.created_at)
        .where(Order.user_id == user.id, Order.client_id.is_not(None))
    ).all()
    active_statuses = ("new", "confirmed", "waiting_materials", "in_work", "ready")
    stats: dict[uuid.UUID, dict] = defaultdict(lambda: {
        "orders_count": 0, "active_orders_count": 0, "total_spent": Decimal(0), "last_order_at": None,
    })
    for cid, st, tp, arch, cat in orders:
        if cid is None:
            continue
        s = stats[cid]
        s["orders_count"] += 1
        if not arch and st in active_statuses:
            s["active_orders_count"] += 1
        if not arch and st != "cancelled" and tp is not None:
            s["total_spent"] += Decimal(tp)
        if cat and (s["last_order_at"] is None or inv.aware(cat) > inv.aware(s["last_order_at"])):
            s["last_order_at"] = cat
    out = []
    for c in rows:
        s = stats[c.id]
        meas = c.measurements or {}
        out.append(ser(c, {
            "has_measurements": bool(any(str(v).strip() for v in meas.values() if v is not None)),
            "orders_count": s["orders_count"],
            "active_orders_count": s["active_orders_count"],
            "total_spent": float(money(s["total_spent"])),
            "last_order_at": s["last_order_at"].isoformat() if s["last_order_at"] else None,
        }))
    return out


@router.post("/clients")
def create_client(body: ClientIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    clean_name = body.name.strip()
    if not clean_name:
        raise err("invalid_client", "Укажите имя клиента", 400)
    c = Client(
        user_id=user.id,
        name=clean_name,
        contact=body.contact.strip(),
        measurements=dict(body.measurements or {}),
        notes=body.notes.strip(),
    )
    db.add(c)
    db.commit()
    return _client_detail_payload(db, user.id, c)


@router.post("/clients/resolve")
def resolve_client(body: ClientResolveIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    clean_name = body.name.strip()
    if not clean_name:
        raise err("invalid_client", "Укажите имя клиента", 400)
    c = _find_or_create_client(db, user.id, clean_name, body.contact)
    # Attach legacy orders matching the exact name (Unicode case-insensitive) where client_id is null
    target_key = clean_name.casefold()
    legacy_orders = db.execute(
        select(Order).where(
            Order.user_id == user.id,
            Order.client_id.is_(None),
        )
    ).scalars().all()
    for lo in legacy_orders:
        if lo.client_name.strip().casefold() == target_key:
            lo.client_id = c.id
    db.commit()
    return _client_detail_payload(db, user.id, c)


@router.get("/clients/{item_id}")
def get_client_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Client, user.id, item_id, "Клиент")
    return _client_detail_payload(db, user.id, c)


@router.patch("/clients/{item_id}")
def patch_client(item_id: str, body: ClientPatch, db: Session = Depends(get_db),
                 user: User = Depends(get_current_user)):
    c = own(db, Client, user.id, item_id, "Клиент")
    updates = body.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"] is not None:
        if not updates["name"].strip():
            raise err("invalid_client", "Укажите имя клиента", 400)
        c.name = updates["name"].strip()
    if "contact" in updates and updates["contact"] is not None:
        c.contact = updates["contact"].strip()
    if "measurements" in updates and updates["measurements"] is not None:
        c.measurements = dict(updates["measurements"])
    if "notes" in updates and updates["notes"] is not None:
        c.notes = updates["notes"]
    if updates.get("requisites") is not None:
        c.requisites = updates["requisites"].strip()
    if "archived" in updates and updates["archived"] is not None:
        c.archived = bool(updates["archived"])
        c.archived_at = datetime.now(UTC) if c.archived else None
    c.version += 1
    db.commit()
    return _client_detail_payload(db, user.id, c)


@router.delete("/clients/{item_id}")
def delete_client(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Client, user.id, item_id, "Клиент")
    c.archived = True
    c.archived_at = datetime.now(UTC)
    c.version += 1
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- timer
def sessions_ser_bulk(
    db: Session,
    user: User,
    sessions: list[WorkSession],
    *,
    preloaded_projects: dict[uuid.UUID, Project] | None = None,
    preloaded_media_urls: dict[uuid.UUID, str | None] | None = None,
) -> list[dict]:
    if not sessions:
        return []
    warn_h = user.settings.long_session_warn_hours if user.settings else 8
    proj_map: dict[uuid.UUID, Project] = dict(preloaded_projects) if preloaded_projects else {}
    missing_proj_ids = list({s.project_id for s in sessions if s.project_id and s.project_id not in proj_map})
    for chunk in _chunked(missing_proj_ids, 400):
        for p in db.execute(select(Project).where(Project.id.in_(chunk))).scalars().all():
            proj_map[p.id] = p
    url_map: dict[uuid.UUID, str | None] = dict(preloaded_media_urls) if preloaded_media_urls else {}
    media_ids = list({
        p.primary_media_id for p in proj_map.values()
        if p.primary_media_id and p.primary_media_id not in url_map
    })
    if media_ids:
        existing_media: set[uuid.UUID] = set()
        for chunk in _chunked(media_ids, 400):
            existing_media.update(
                db.execute(select(MediaAsset.id).where(MediaAsset.id.in_(chunk), ~MediaAsset.archived)).scalars().all()
            )
        for mid in media_ids:
            url_map[mid] = f"/api/v1/media/{mid}/content?v=2&variant=thumb" if mid in existing_media else None
    out = []
    for s in sessions:
        secs = elapsed_seconds(s)
        cost = labor_cost(s)
        proj = proj_map.get(s.project_id) if s.project_id else None
        out.append(ser(s, {
            "elapsed_seconds": secs,
            "labor_cost": float(money(cost)) if cost is not None else None,
            "is_long_running": s.status == "running" and secs > warn_h * 3600,
            "project_name": proj.name if proj else "",
            "project_media_url": url_map.get(proj.primary_media_id) if proj and proj.primary_media_id else None,
        }))
    return out


def session_ser(db: Session, user: User, s: WorkSession) -> dict:
    return sessions_ser_bulk(db, user, [s])[0]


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
    return sessions_ser_bulk(db, user, rows)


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
                       stage_id=uq(body.stage_id), hourly_rate=body.hourly_rate, comment=body.comment, at=body.at)
    db.flush()
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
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
    refresh_cost_snapshot_if_completed(db, user_id=user.id, project=db.get(Project, s.project_id))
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
        raise err("invalid_session_state", "Изменить можно только завершённые сессии", 409)
    if body.duration_seconds is not None:
        s.duration_seconds = int(body.duration_seconds)
        s.accumulated_seconds = int(body.duration_seconds)
    if body.hourly_rate is not None:
        s.hourly_rate = body.hourly_rate
    if body.comment is not None:
        s.comment = body.comment
    if body.stage_id is not None:
        stage = own(db, WorkStage, user.id, body.stage_id, "Этап") if body.stage_id else None
        s.stage_id = stage.id if stage else None
        s.stage_name = stage.name if stage else ""
    if body.at is not None:
        s.created_at = s.ended_at = check_worked_at(body.at)
    s.version += 1
    db.flush()
    p = db.get(Project, s.project_id)
    if p and p.user_id == user.id:
        refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return session_ser(db, user, s)


@router.delete("/work-sessions/{sid}")
def delete_session_ep(sid: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = own_session(db, user, sid)
    project_id = s.project_id
    db.delete(s)
    db.flush()
    p = db.get(Project, project_id)
    if p and p.user_id == user.id:
        refresh_cost_snapshot_if_completed(db, user_id=user.id, project=p)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- collections
def _collection_item_media_url(
    db: Session,
    it: CollectionItem,
    mat_map: dict[uuid.UUID, Material],
    proj_map: dict[uuid.UUID, Project],
    pat_map: dict[uuid.UUID, Pattern],
) -> tuple[str | None, str]:
    if it.media_id:
        return primary_media_url(db, it.media_id), it.title
    if it.ref_id:
        if it.kind == "material":
            m = mat_map.get(it.ref_id)
            if m:
                return primary_media_url(db, m.primary_media_id), m.name
        elif it.kind == "project":
            p = proj_map.get(it.ref_id)
            if p:
                return primary_media_url(db, p.primary_media_id), p.name
        elif it.kind == "pattern":
            pat = pat_map.get(it.ref_id)
            if pat:
                if pat.primary_media_id:
                    asset = db.get(MediaAsset, pat.primary_media_id)
                    if asset and asset.kind == "image":
                        return f"/api/v1/media/{asset.id}/content?v=2&variant=thumb", pat.name
                return None, pat.name
    return None, it.title


def _load_collection_refs(
    db: Session,
    user_id: uuid.UUID,
    items: list[CollectionItem],
) -> tuple[dict[uuid.UUID, Material], dict[uuid.UUID, Project], dict[uuid.UUID, Pattern]]:
    mat_ids = list({it.ref_id for it in items if not it.media_id and it.kind == "material" and it.ref_id})
    proj_ids = list({it.ref_id for it in items if not it.media_id and it.kind == "project" and it.ref_id})
    pat_ids = list({it.ref_id for it in items if not it.media_id and it.kind == "pattern" and it.ref_id})
    mat_map: dict[uuid.UUID, Material] = {}
    proj_map: dict[uuid.UUID, Project] = {}
    pat_map: dict[uuid.UUID, Pattern] = {}
    for chunk in _chunked(mat_ids, 400):
        for obj in db.execute(select(Material).where(Material.id.in_(chunk), Material.user_id == user_id)).scalars().all():
            mat_map[obj.id] = obj
    for chunk in _chunked(proj_ids, 400):
        for obj in db.execute(select(Project).where(Project.id.in_(chunk), Project.user_id == user_id)).scalars().all():
            proj_map[obj.id] = obj
    for chunk in _chunked(pat_ids, 400):
        for obj in db.execute(select(Pattern).where(Pattern.id.in_(chunk), Pattern.user_id == user_id)).scalars().all():
            pat_map[obj.id] = obj
    return mat_map, proj_map, pat_map


def collections_extra_bulk(db: Session, user_id: uuid.UUID, collections: list[Collection]) -> dict[uuid.UUID, dict]:
    if not collections:
        return {}
    col_ids = [c.id for c in collections]
    items_by_col: dict[uuid.UUID, list[CollectionItem]] = defaultdict(list)
    preview_items: list[CollectionItem] = []
    links_by_col: dict[uuid.UUID, PinterestBoardLink] = {}
    for chunk in _chunked(col_ids, 400):
        for it in db.execute(
            select(CollectionItem)
            .where(CollectionItem.collection_id.in_(chunk), ~CollectionItem.archived)
            .order_by(CollectionItem.sort_order)
        ).scalars().all():
            bucket = items_by_col[it.collection_id]
            if len(bucket) < 6:
                preview_items.append(it)
            bucket.append(it)
        for ln in db.execute(
            select(PinterestBoardLink).where(
                PinterestBoardLink.user_id == user_id,
                PinterestBoardLink.collection_id.in_(chunk),
            )
        ).scalars().all():
            if ln.collection_id not in links_by_col:
                links_by_col[ln.collection_id] = ln
    mat_map, proj_map, pat_map = _load_collection_refs(db, user_id, preview_items)
    media_ids = {c.cover_media_id for c in collections} | {it.media_id for it in preview_items} | {
        o.primary_media_id for m in (mat_map, proj_map, pat_map) for o in m.values()}
    # Держим ссылки: пока объекты в identity map сессии, db.get() ниже не ходит в базу за каждым фото
    _assets = [a for chunk in _chunked([i for i in media_ids if i], 400)
               for a in db.execute(select(MediaAsset).where(MediaAsset.id.in_(chunk))).scalars()]
    out: dict[uuid.UUID, dict] = {}
    for c in collections:
        c_items = items_by_col.get(c.id, [])
        thumb_urls = []
        for it in c_items[:6]:
            url, _ = _collection_item_media_url(db, it, mat_map, proj_map, pat_map)
            if url:
                thumb_urls.append(url)
        link = links_by_col.get(c.id)
        out[c.id] = {
            "items_count": len(c_items),
            "thumb_urls": thumb_urls,
            "pinterest_link_id": str(link.id) if link else None,
            "pinterest_board_id": link.board_id if link else None,
            "pinterest_board_name": link.board_name if link else None,
            "pinterest_url": (link.board_url or None) if link else None,
            "pinterest_auto_sync": bool(link.auto_sync) if link else None,
            "pinterest_last_synced_at": link.last_synced_at.isoformat() if (link and link.last_synced_at) else None,
            "pinterest_syncing": bool(link and is_link_syncing(link.id)),
            "cover_url": primary_media_url(db, c.cover_media_id) or (thumb_urls[0] if thumb_urls else None),
        }
    return out


def collection_extra(db: Session, c: Collection) -> dict:
    return collections_extra_bulk(db, c.user_id, [c])[c.id]


@router.get("/collections")
def list_collections(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(select(Collection).where(
        Collection.user_id == user.id, ~Collection.archived).order_by(Collection.created_at.desc())).scalars().all()
    extras_map = collections_extra_bulk(db, user.id, rows)
    return [ser(c, extras_map[c.id]) for c in rows]


@router.post("/collections")
def create_collection(body: CollectionIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = Collection(user_id=user.id, name=body.name.strip() or "Идея", description=body.description,
                   tags=list(body.tags or []), cover_media_id=uq(body.cover_media_id))
    db.add(c)
    db.commit()
    return ser(c, collection_extra(db, c))


@router.get("/collections/feed")
def collections_feed(
    collection_id: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 60,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    page = max(1, page)
    page_size = max(1, min(120, page_size))
    base_filters = [
        CollectionItem.user_id == user.id,
        Collection.user_id == user.id,
        ~Collection.archived,
        ~CollectionItem.archived,
        CollectionItem.kind == "media",
        CollectionItem.media_id.is_not(None),
        MediaAsset.archived.is_(False),
    ]
    if collection_id:
        base_filters.append(CollectionItem.collection_id == uq(collection_id))

    select_stmt = (
        select(CollectionItem, Collection.name, MediaAsset.width, MediaAsset.height)
        .join(Collection, Collection.id == CollectionItem.collection_id)
        .outerjoin(MediaAsset, MediaAsset.id == CollectionItem.media_id)
        .where(*base_filters)
        .order_by(Collection.updated_at.desc(), Collection.created_at.desc(), CollectionItem.sort_order.asc())
    )
    needle = (q or "").strip().casefold()
    if needle:
        all_rows = db.execute(select_stmt).all()
        filtered = [
            row
            for row in all_rows
            if needle in f"{row[0].title or ''} {row[1] or ''}".casefold()
        ]
        total = len(filtered)
        page_rows = filtered[(page - 1) * page_size : page * page_size]
    else:
        count_stmt = (
            select(func.count(CollectionItem.id))
            .join(Collection, Collection.id == CollectionItem.collection_id)
            .outerjoin(MediaAsset, MediaAsset.id == CollectionItem.media_id)
            .where(*base_filters)
        )
        total = int(db.execute(count_stmt).scalar_one())
        page_rows = db.execute(select_stmt.offset((page - 1) * page_size).limit(page_size)).all()

    page_col_ids = list({row[0].collection_id for row in page_rows})
    board_url_by_col: dict[uuid.UUID, str] = {}
    if page_col_ids:
        for lk in db.execute(
            select(PinterestBoardLink).where(
                PinterestBoardLink.user_id == user.id,
                PinterestBoardLink.collection_id.in_(page_col_ids),
            )
        ).scalars().all():
            if lk.board_url:
                board_url_by_col[lk.collection_id] = lk.board_url

    return {
        "items": [
            {
                "id": str(ci.id),
                "collection_id": str(ci.collection_id),
                "collection_name": col_name or "",
                "board_url": board_url_by_col.get(ci.collection_id) or None,
                "media_id": str(ci.media_id),
                "thumb_url": f"/api/v1/media/{ci.media_id}/content?v=2&variant=thumb",
                "full_url": f"/api/v1/media/{ci.media_id}/content",
                "width": width,
                "height": height,
                "title": ci.title or "",
                "url": ci.url or "",
                "sort_order": ci.sort_order,
            }
            for ci, col_name, width, height in page_rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": (page * page_size) < total,
    }


@router.get("/collections/{item_id}")
def get_collection(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    items = db.execute(select(CollectionItem).where(CollectionItem.collection_id == c.id, ~CollectionItem.archived)
                       .order_by(CollectionItem.sort_order)).scalars().all()
    mat_map, proj_map, pat_map = _load_collection_refs(db, user.id, items)
    link = db.execute(
        select(PinterestBoardLink).where(
            PinterestBoardLink.user_id == user.id,
            PinterestBoardLink.collection_id == c.id,
        )
    ).scalars().first()
    thumb_urls = []
    out_items = []
    all_media_ids = list(
        {
            mid
            for pat in pat_map.values()
            for mid in (pat.primary_media_id, pat.pdf_media_id)
            if mid is not None
        }
        | {it.media_id for it in items if it.media_id is not None}
    )
    media_map: dict[uuid.UUID, MediaAsset] = {}
    if all_media_ids:
        for asset in db.execute(select(MediaAsset).where(MediaAsset.id.in_(all_media_ids), ~MediaAsset.archived)).scalars().all():
            media_map[asset.id] = asset
    for idx, it in enumerate(items):
        if it.kind == "pattern" and it.ref_id and it.ref_id in pat_map and not it.media_id:
            pat = pat_map[it.ref_id]
            cover_asset = media_map.get(pat.primary_media_id) if pat.primary_media_id else None
            legacy_pdf = cover_asset if (cover_asset and cover_asset.kind != "image") else None
            if legacy_pdf:
                cover_asset = None
            pdf_asset = (media_map.get(pat.pdf_media_id) if pat.pdf_media_id else None) or legacy_pdf
            thumb_url = f"/api/v1/media/{cover_asset.id}/content?v=2&variant=thumb" if cover_asset else None
            ref_name = pat.name
            extra_item = {
                "thumb_url": thumb_url,
                "full_url": f"/api/v1/media/{cover_asset.id}/content" if cover_asset else None,
                "width": cover_asset.width if cover_asset else None,
                "height": cover_asset.height if cover_asset else None,
                "ref_name": ref_name,
                "pdf_url": f"/api/v1/media/{pdf_asset.id}/content" if pdf_asset else None,
                "sizes": pat.sizes,
                "recommended_usage": pat.recommended_usage,
                "pattern_url": pat.url,
            }
        else:
            thumb_url, ref_name = _collection_item_media_url(db, it, mat_map, proj_map, pat_map)
            item_asset = media_map.get(it.media_id) if it.media_id else None
            if it.media_id:
                full_url = f"/api/v1/media/{it.media_id}/content"
            elif thumb_url:
                full_url = thumb_url.replace("?variant=thumb", "")
            else:
                full_url = None
            extra_item = {
                "thumb_url": thumb_url,
                "full_url": full_url,
                "width": item_asset.width if item_asset else None,
                "height": item_asset.height if item_asset else None,
                "ref_name": ref_name,
            }
        if idx < 6 and thumb_url:
            thumb_urls.append(thumb_url)
        out_items.append(ser(it, extra_item))
    col_extra = {
        "items_count": len(items),
        "thumb_urls": thumb_urls,
        "pinterest_link_id": str(link.id) if link else None,
        "pinterest_board_id": link.board_id if link else None,
        "pinterest_board_name": link.board_name if link else None,
        "pinterest_url": (link.board_url or None) if link else None,
        "pinterest_auto_sync": bool(link.auto_sync) if link else None,
        "pinterest_last_synced_at": link.last_synced_at.isoformat() if (link and link.last_synced_at) else None,
        "pinterest_syncing": bool(link and is_link_syncing(link.id)),
        "cover_url": primary_media_url(db, c.cover_media_id) or (thumb_urls[0] if thumb_urls else None),
    }
    return {**ser(c, col_extra), "items": out_items}


@router.patch("/collections/{item_id}")
def patch_collection(item_id: str, body: CollectionIn, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    data = body.model_dump(exclude_unset=True)
    if "name" in data and str(data["name"]).strip():
        c.name = str(data["name"]).strip()
    if "description" in data:
        c.description = str(data["description"])
    if "tags" in data:
        c.tags = list(data["tags"] or [])
    if "cover_media_id" in data and data["cover_media_id"] is not None:
        c.cover_media_id = uq(data["cover_media_id"])
    if "archived" in data and data["archived"] is not None:
        c.archived = bool(data["archived"])
        c.archived_at = datetime.now(UTC) if c.archived else None
    c.version += 1
    db.commit()
    return ser(c, collection_extra(db, c))


@router.delete("/collections/{item_id}")
def delete_collection(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    c.archived = True
    c.archived_at = datetime.now(UTC)
    c.version += 1
    db.commit()
    return {"ok": True}


@router.post("/collections/{item_id}/items")
def add_collection_item(item_id: str, body: CollectionItemIn, db: Session = Depends(get_db),
                        user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    ref_id = uq(body.ref_id)
    ref_model = {"material": Material, "project": Project, "pattern": Pattern}.get(body.kind)
    if ref_id and ref_model:
        own(db, ref_model, user.id, ref_id)
    if body.kind in ("material", "pattern") and ref_id:
        existing = db.execute(select(CollectionItem).where(
            CollectionItem.collection_id == c.id,
            CollectionItem.kind == body.kind,
            CollectionItem.ref_id == ref_id,
            ~CollectionItem.archived)).scalars().first()
        if existing:
            return ser(existing)
    max_order = db.execute(select(func.coalesce(func.max(CollectionItem.sort_order), -1)).where(
        CollectionItem.collection_id == c.id)).scalar_one()
    it = CollectionItem(user_id=user.id, collection_id=c.id, kind=body.kind, ref_id=ref_id,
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


def _move_items(db: Session, user: User, items: list[CollectionItem], body: CollectionItemMoveIn) -> dict:
    """Перенос в другую идею одной транзакцией; с new_name идея создаётся в ней же."""
    name = body.new_name.strip()
    if name:
        target = Collection(user_id=user.id, name=name, description="", tags=[])
        db.add(target)
        db.flush()
    elif body.collection_id:
        target = own(db, Collection, user.id, body.collection_id, "Подборка")
        if target.archived:
            raise err("not_found", "Идея не найдена", 404)
    else:
        raise err("target_required", "Выберите идею или укажите название новой", 400)
    there = db.execute(select(CollectionItem).where(CollectionItem.collection_id == target.id)).scalars().all()
    order = max((x.sort_order for x in there), default=-1)
    refs = {(x.kind, x.ref_id) for x in there if x.ref_id and not x.archived}
    for it in items:
        if it.collection_id == target.id:
            continue
        if it.kind in ("material", "pattern", "project") and it.ref_id:
            if (it.kind, it.ref_id) in refs:
                db.delete(it)  # там уже есть ссылка на ту же запись, вторая не нужна
                continue
            refs.add((it.kind, it.ref_id))
        if it.media_id:
            source = db.get(Collection, it.collection_id)
            if source and source.cover_media_id == it.media_id:
                source.cover_media_id = None
            asset = db.get(MediaAsset, it.media_id)
            if asset and asset.owner_type == "collection" and asset.owner_id == it.collection_id:
                asset.owner_id = target.id
        order += 1
        it.collection_id = target.id
        it.sort_order = order
    db.commit()
    return {"id": str(target.id), "name": target.name}


@router.patch("/collections/{item_id}/items/{it_id}")
def patch_collection_item(item_id: str, it_id: str, body: CollectionItemPatch, db: Session = Depends(get_db),
                          user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    it = own(db, CollectionItem, user.id, it_id, "Элемент")
    if it.collection_id != c.id or it.archived:
        raise err("not_found", "Элемент не найден", 404)
    updates = body.model_dump(exclude_unset=True)
    if "title" in updates:
        it.title = "" if updates["title"] is None else str(updates["title"])
    if "text" in updates:
        it.text = "" if updates["text"] is None else str(updates["text"])
    if "url" in updates:
        it.url = "" if updates["url"] is None else str(updates["url"])
    if "media_id" in updates:
        it.media_id = own(db, MediaAsset, user.id, updates["media_id"], "Фото").id if updates["media_id"] else None
    if "sort_order" in updates and updates["sort_order"] is not None:
        it.sort_order = int(updates["sort_order"])
    db.commit()
    return ser(it)


@router.post("/collections/{item_id}/items/{it_id}/move")
def move_collection_item(item_id: str, it_id: str, body: CollectionItemMoveIn, db: Session = Depends(get_db),
                         user: User = Depends(get_current_user)):
    it = own(db, CollectionItem, user.id, it_id, "Элемент")
    if it.collection_id != uq(item_id) or it.archived:
        raise err("not_found", "Элемент не найден", 404)
    return _move_items(db, user, [it], body)


@router.post("/collections/move-items")
def move_collection_items(body: CollectionItemsMoveIn, db: Session = Depends(get_db),
                          user: User = Depends(get_current_user)):
    ids = list(dict.fromkeys(uq(i) for i in body.item_ids))
    found = {it.id: it for it in db.execute(select(CollectionItem).where(
        CollectionItem.id.in_(ids), CollectionItem.user_id == user.id, ~CollectionItem.archived)).scalars()}
    if len(found) != len(ids):
        raise err("not_found", "Часть элементов уже удалена, обновите страницу", 404)
    return _move_items(db, user, [found[i] for i in ids], body)


@router.delete("/collections/{item_id}/items/{it_id}")
def delete_collection_item(item_id: str, it_id: str, db: Session = Depends(get_db),
                           user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    it = own(db, CollectionItem, user.id, it_id, "Элемент")
    if it.collection_id != c.id:
        raise err("not_found", "Элемент не найден", 404)
    it.archived = True
    it.archived_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}


def _serialize_pinterest_link(db: Session, link: PinterestBoardLink) -> dict:
    col = db.get(Collection, link.collection_id)
    return {
        "id": str(link.id),
        "board_id": link.board_id,
        "board_name": link.board_name,
        "board_privacy": link.board_privacy,
        "board_url": link.board_url,
        "collection_id": str(link.collection_id),
        "collection_name": col.name if col else link.board_name,
        "collection_archived": bool(col.archived) if col else False,
        "auto_sync": bool(link.auto_sync),
        "last_synced_at": link.last_synced_at.isoformat() if link.last_synced_at else None,
        "last_sync_count": int(link.last_sync_count or 0),
        "last_error": link.last_error or "",
        "sync_in_progress": is_link_syncing(link.id),
        "source": "public_url" if is_public_board_link(link) else "oauth",
    }


@router.get("/pinterest/status")
def pinterest_status(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    settings = get_settings()
    redirect_uri = resolve_redirect_uri(settings, str(request.base_url))
    conn = db.execute(select(PinterestConnection).where(PinterestConnection.user_id == user.id)).scalar_one_or_none()
    links = db.execute(
        select(PinterestBoardLink)
        .where(PinterestBoardLink.user_id == user.id)
        .order_by(PinterestBoardLink.created_at.desc())
    ).scalars().all()
    return {
        "configured": pinterest_is_configured(settings),
        "redirect_uri": redirect_uri,
        "connected": bool(conn),
        "username": conn.pinterest_username if conn else "",
        "account_type": conn.pinterest_account_type if conn else "",
        "last_error": conn.last_error if conn else "",
        "worker_running": is_worker_running(),
        "sync_interval_minutes": 30,
        "links": [_serialize_pinterest_link(db, lk) for lk in links],
    }


@router.post("/pinterest/oauth/start")
def pinterest_oauth_start(
    request: Request,
    body: PinterestOAuthStartIn | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    settings = get_settings()
    if not pinterest_is_configured(settings):
        raise err(
            "pinterest_not_configured",
            "Задайте PINTEREST_CLIENT_ID и PINTEREST_CLIENT_SECRET на сервере",
            503,
        )
    now = datetime.now(UTC)
    expired = db.execute(
        select(PinterestOAuthState).where(PinterestOAuthState.expires_at < now)
    ).scalars().all()
    for row in expired:
        db.delete(row)
    state = new_token()
    return_to = sanitize_return_to(body.return_to if body else None)
    redirect_uri = resolve_redirect_uri(settings, str(request.base_url))
    db.add(PinterestOAuthState(
        state=state,
        user_id=user.id,
        return_to=return_to,
        expires_at=now + timedelta(minutes=15),
    ))
    db.commit()
    return {"authorize_url": build_authorize_url(settings.pinterest_client_id, redirect_uri, state)}


@router.get("/pinterest/oauth/callback")
def pinterest_oauth_callback(request: Request, db: Session = Depends(get_db)):
    settings = get_settings()
    code = (request.query_params.get("code") or "").strip()
    state = (request.query_params.get("state") or "").strip()
    oauth_error = (request.query_params.get("error") or "").strip()
    if not state:
        return RedirectResponse(append_query("/profile?tab=settings", {"pinterest": "error"}), status_code=302)
    state_row = db.get(PinterestOAuthState, state)
    if not state_row or inv.aware(state_row.expires_at) < datetime.now(UTC):
        if state_row:
            db.delete(state_row)
            db.commit()
        return RedirectResponse(append_query("/profile?tab=settings", {"pinterest": "error"}), status_code=302)
    return_to = sanitize_return_to(state_row.return_to)
    target_user_id = state_row.user_id
    # Одноразовый state удаляем сразу
    db.delete(state_row)
    db.commit()

    # Если браузер прислал текущую cookie-сессию — проверяем, что это тот же пользователь
    sess_cookie = request.cookies.get("swatch_session")
    if sess_cookie:
        sess = db.execute(
            select(UserSession).where(UserSession.token_hash == token_hash(sess_cookie))
        ).scalar_one_or_none()
        # Просроченная cookie не мешает: callback приходит на старый домен, где сессия могла давно кончиться
        if sess and inv.aware(sess.expires_at) >= datetime.now(UTC) and sess.user_id != target_user_id:
            return RedirectResponse(append_query(return_to, {"pinterest": "error"}), status_code=302)

    if oauth_error or not code:
        status_param = "cancelled" if oauth_error == "access_denied" else "error"
        return RedirectResponse(append_query(return_to, {"pinterest": status_param}), status_code=302)

    if not pinterest_is_configured(settings):
        return RedirectResponse(append_query(return_to, {"pinterest": "error"}), status_code=302)

    redirect_uri = resolve_redirect_uri(settings, str(request.base_url))
    try:
        tokens = exchange_code_for_tokens(settings, code, redirect_uri)
        access_token = str(tokens["access_token"])
        account = fetch_user_account(settings, access_token)
    except Exception:
        return RedirectResponse(append_query(return_to, {"pinterest": "error"}), status_code=302)

    now = datetime.now(UTC)
    expires_in = int(tokens.get("expires_in") or 2592000)
    refresh_expires_in = tokens.get("refresh_token_expires_in")
    conn = db.execute(
        select(PinterestConnection).where(PinterestConnection.user_id == target_user_id)
    ).scalar_one_or_none()
    if conn:
        conn.pinterest_username = str(account.get("username") or "")[:120]
        conn.pinterest_account_type = str(account.get("account_type") or "")[:40]
        conn.access_token = access_token
        if tokens.get("refresh_token"):
            conn.refresh_token = str(tokens["refresh_token"])
        conn.token_expires_at = now + timedelta(seconds=expires_in)
        if refresh_expires_in:
            conn.refresh_expires_at = now + timedelta(seconds=int(refresh_expires_in))
        conn.scopes = str(tokens.get("scope") or "")[:300]
        conn.last_error = ""
        conn.updated_at = now
    else:
        db.add(PinterestConnection(
            user_id=target_user_id,
            pinterest_username=str(account.get("username") or "")[:120],
            pinterest_account_type=str(account.get("account_type") or "")[:40],
            access_token=access_token,
            refresh_token=str(tokens.get("refresh_token") or ""),
            token_expires_at=now + timedelta(seconds=expires_in),
            refresh_expires_at=(now + timedelta(seconds=int(refresh_expires_in))) if refresh_expires_in else None,
            scopes=str(tokens.get("scope") or "")[:300],
            last_error="",
        ))
    db.commit()
    return RedirectResponse(append_query(return_to, {"pinterest": "connected"}), status_code=302)


@router.post("/pinterest/disconnect")
def pinterest_disconnect(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    conn = db.execute(select(PinterestConnection).where(PinterestConnection.user_id == user.id)).scalar_one_or_none()
    if conn:
        db.delete(conn)
    states = db.execute(select(PinterestOAuthState).where(PinterestOAuthState.user_id == user.id)).scalars().all()
    for st in states:
        db.delete(st)
    db.commit()
    return {"ok": True}


@router.get("/pinterest/boards")
def pinterest_list_boards(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    settings = get_settings()
    conn = db.execute(select(PinterestConnection).where(PinterestConnection.user_id == user.id)).scalar_one_or_none()
    if not conn:
        raise err("pinterest_not_connected", "Сначала подключите аккаунт Pinterest", 400)
    token = get_valid_access_token(db, conn, settings)
    boards = fetch_boards(settings, token)
    links = db.execute(
        select(PinterestBoardLink).where(PinterestBoardLink.user_id == user.id)
    ).scalars().all()
    link_by_board = {lk.board_id: _serialize_pinterest_link(db, lk) for lk in links}
    out = []
    for b in boards:
        lk = link_by_board.get(b["id"])
        out.append({
            **b,
            "linked_collection_id": lk["collection_id"] if lk else None,
            "link_id": lk["id"] if lk else None,
            "auto_sync": lk["auto_sync"] if lk else False,
            "last_synced_at": lk["last_synced_at"] if lk else None,
        })
    return out


@router.post("/pinterest/links")
def pinterest_create_link(
    body: PinterestLinkCreateIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    board_id = body.board_id.strip()[:128]
    if not board_id:
        raise err("invalid_board", "Не указана доска Pinterest", 400)
    board_url = (body.board_url or "").strip()[:500]
    if board_url and not is_allowed_pinterest_url(board_url):
        board_url = ""
    existing = db.execute(
        select(PinterestBoardLink).where(
            PinterestBoardLink.user_id == user.id,
            PinterestBoardLink.board_id == board_id,
        )
    ).scalar_one_or_none()
    if existing:
        existing.board_name = body.board_name.strip()[:200] or existing.board_name
        existing.board_privacy = (body.board_privacy or existing.board_privacy).upper()[:32]
        if board_url:
            existing.board_url = board_url
        existing.auto_sync = bool(body.auto_sync)
        col = db.get(Collection, existing.collection_id)
        if col and col.archived:
            col.archived = False
        existing.updated_at = datetime.now(UTC)
        db.commit()
        enqueue_board_sync(existing.id)
        return _serialize_pinterest_link(db, existing)

    name = (body.collection_name or body.board_name or "Доска Pinterest").strip()[:200]
    col = Collection(user_id=user.id, name=name, description="", tags=[])
    db.add(col)
    db.flush()
    link = PinterestBoardLink(
        user_id=user.id,
        board_id=board_id,
        board_name=(body.board_name.strip() or name)[:200],
        board_privacy=(body.board_privacy or "PUBLIC").upper()[:32],
        board_url=board_url,
        collection_id=col.id,
        auto_sync=bool(body.auto_sync),
    )
    db.add(link)
    db.commit()
    enqueue_board_sync(link.id)
    return _serialize_pinterest_link(db, link)


@router.post("/pinterest/public-links")
def pinterest_create_public_link(
    body: PinterestPublicLinkCreateIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    board_id, board_url, _, _ = resolve_public_board_url(body.url)
    board_title, board_desc, _ = fetch_public_board_pins(board_url)
    existing = db.execute(
        select(PinterestBoardLink).where(
            PinterestBoardLink.user_id == user.id,
            PinterestBoardLink.board_id == board_id,
        )
    ).scalar_one_or_none()
    if existing:
        existing.board_name = board_title[:200]
        existing.board_url = board_url
        existing.auto_sync = bool(body.auto_sync)
        col = db.get(Collection, existing.collection_id)
        if col and col.archived:
            col.archived = False
        existing.updated_at = datetime.now(UTC)
        db.commit()
        enqueue_board_sync(existing.id)
        return _serialize_pinterest_link(db, existing)

    name = (body.collection_name or board_title or "Доска Pinterest").strip()[:200]
    col = Collection(user_id=user.id, name=name, description=board_desc[:400], tags=[])
    db.add(col)
    db.flush()
    link = PinterestBoardLink(
        user_id=user.id,
        board_id=board_id,
        board_name=board_title[:200],
        board_privacy="PUBLIC",
        board_url=board_url,
        collection_id=col.id,
        auto_sync=bool(body.auto_sync),
    )
    db.add(link)
    db.commit()
    enqueue_board_sync(link.id)
    return _serialize_pinterest_link(db, link)


@router.patch("/pinterest/links/{link_id}")
def pinterest_patch_link(
    link_id: str,
    body: PinterestLinkPatchIn,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    link = own(db, PinterestBoardLink, user.id, link_id, "Привязка доски")
    if body.auto_sync is not None:
        link.auto_sync = bool(body.auto_sync)
    link.updated_at = datetime.now(UTC)
    db.commit()
    return _serialize_pinterest_link(db, link)


@router.delete("/pinterest/links/{link_id}")
def pinterest_delete_link(
    link_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    link = own(db, PinterestBoardLink, user.id, link_id, "Привязка доски")
    synced = db.execute(
        select(PinterestSyncedPin).where(PinterestSyncedPin.link_id == link.id)
    ).scalars().all()
    for row in synced:
        db.delete(row)
    db.flush()
    db.delete(link)
    db.commit()
    return {"ok": True}


@router.post("/pinterest/links/{link_id}/sync")
def pinterest_sync_link(
    link_id: str,
    body: PinterestSyncIn | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    link = own(db, PinterestBoardLink, user.id, link_id, "Привязка доски")
    if body and body.background and enqueue_board_sync(link.id):
        return {
            "link_id": str(link.id),
            "collection_id": str(link.collection_id),
            "queued": True,
            "added": 0,
            "skipped": 0,
            "has_more": False,
            "sync_in_progress": True,
            "last_synced_at": link.last_synced_at.isoformat() if link.last_synced_at else None,
        }
    limit = max(1, min(50, int(body.limit if body else 20)))
    with get_link_lock(link.id):
        if is_public_board_link(link):
            return sync_public_board_link(db, user.id, link, limit=limit)
        settings = get_settings()
        conn = db.execute(select(PinterestConnection).where(PinterestConnection.user_id == user.id)).scalar_one_or_none()
        if not conn:
            raise err("pinterest_not_connected", "Сначала подключите аккаунт Pinterest", 400)
        return sync_board_link(db, user.id, conn, link, settings, limit=limit)


@router.post("/pinterest/sync-all")
def pinterest_sync_all(
    body: PinterestSyncAllIn | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    settings = get_settings()
    conn = db.execute(select(PinterestConnection).where(PinterestConnection.user_id == user.id)).scalar_one_or_none()
    force = bool(body.force) if body else False
    background = bool(body.background) if body else False
    now = datetime.now(UTC)
    links = db.execute(
        select(PinterestBoardLink)
        .where(PinterestBoardLink.user_id == user.id, PinterestBoardLink.auto_sync)
        .order_by(PinterestBoardLink.last_synced_at.asc().nullsfirst())
    ).scalars().all()
    if background and is_worker_running():
        eligible = []
        for lk in links:
            col = db.get(Collection, lk.collection_id)
            if not col or col.archived:
                continue
            if not force and lk.last_synced_at and inv.aware(lk.last_synced_at) > now - timedelta(minutes=2):
                continue
            if not force and not auto_sync_allowed(lk.id, now):
                continue
            if is_public_board_link(lk) or (conn and pinterest_is_configured(settings)):
                eligible.append(lk)
        queued = enqueue_boards_sync([lk.id for lk in eligible])
        return {
            "queued": queued,
            "synced": 0,
            "added": 0,
            "sync_in_progress": queued > 0 or any(is_link_syncing(lk.id) for lk in links),
            "results": [],
        }
    results = []
    total_added = 0
    for lk in links:
        col = db.get(Collection, lk.collection_id)
        if not col or col.archived:
            continue
        if not force and lk.last_synced_at and inv.aware(lk.last_synced_at) > now - timedelta(minutes=10):
            continue
        try:
            with get_link_lock(lk.id):
                if is_public_board_link(lk):
                    res = sync_public_board_link(db, user.id, lk, limit=15)
                elif conn and pinterest_is_configured(settings):
                    res = sync_board_link(db, user.id, conn, lk, settings, limit=15)
                else:
                    continue
            results.append(res)
            total_added += int(res.get("added") or 0)
        except Exception as exc:
            lk.last_error = str(exc)[:240]
            lk.updated_at = now
            db.commit()
            results.append({"link_id": str(lk.id), "error": lk.last_error})
    return {"synced": len(results), "added": total_added, "results": results}


@router.post("/collections/{item_id}/to-project")
def collection_to_project(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own(db, Collection, user.id, item_id, "Подборка")
    p = Project(user_id=user.id, name=c.name, description=c.description, tags=list(c.tags or []),
                primary_media_id=c.cover_media_id, status="idea",
                hourly_rate=user.settings.hourly_rate if user.settings else None)
    db.add(p)
    db.flush()
    seen_material_ids: set[uuid.UUID] = set()
    seen_pattern_ids: set[uuid.UUID] = set()
    for it in db.execute(select(CollectionItem).where(CollectionItem.collection_id == c.id, ~CollectionItem.archived)).scalars().all():
        if it.kind == "material" and it.ref_id:
            if it.ref_id in seen_material_ids:
                continue
            mat = db.get(Material, it.ref_id)
            if mat and mat.user_id == user.id:  # материал могли удалить навсегда, карточка на доске осталась
                seen_material_ids.add(it.ref_id)
                db.add(ProjectMaterial(user_id=user.id, project_id=p.id, material_id=mat.id,
                                       planned_qty=Decimal(0), unit=mat.base_unit))
        if it.kind == "pattern" and it.ref_id:
            if it.ref_id in seen_pattern_ids:
                continue
            pat = db.get(Pattern, it.ref_id)
            if pat and pat.user_id == user.id:
                seen_pattern_ids.add(it.ref_id)
                db.add(ProjectPattern(user_id=user.id, project_id=p.id, pattern_id=pat.id, cost_share=None))
        if it.kind in ("link", "note"):
            db.add(JournalEntry(user_id=user.id, project_id=p.id, kind="note",
                                text=it.text or it.url, media_ids=[]))
        if it.media_id:
            db.add(JournalEntry(user_id=user.id, project_id=p.id, kind="photo",
                                text=it.title, media_ids=[str(it.media_id)]))
    db.commit()
    return ser(p, project_extra(db, p))


@router.post("/collections/{item_id}/items/{ci_id}/to-project")
def collection_item_to_project(
    item_id: str,
    ci_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    c = own(db, Collection, user.id, item_id, "Подборка")
    it = own(db, CollectionItem, user.id, ci_id, "Элемент подборки")
    if it.collection_id != c.id:
        raise err("not_found", "Элемент не найден", 404)
    mat = None
    pat = None
    if it.kind == "material" and it.ref_id:
        cand = db.get(Material, it.ref_id)
        if cand and cand.user_id == user.id:
            mat = cand
    elif it.kind == "pattern" and it.ref_id:
        cand_pat = db.get(Pattern, it.ref_id)
        if cand_pat and cand_pat.user_id == user.id:
            pat = cand_pat
    if mat:
        name = mat.name
    elif pat:
        name = pat.name
    else:
        first_line = next((ln.strip() for ln in (it.text or "").splitlines() if ln.strip()), "")
        name = (it.title or "").strip()[:120] or first_line[:120] or c.name
    pat_cover_id = None
    if pat and pat.primary_media_id:
        asset = db.get(MediaAsset, pat.primary_media_id)
        if asset and asset.kind == "image":
            pat_cover_id = asset.id
    primary_media_id = it.media_id or (mat.primary_media_id if mat else None) or pat_cover_id or c.cover_media_id
    p = Project(
        user_id=user.id,
        name=name,
        project_type=(pat.project_type or "Прочее") if pat else "Прочее",
        description=it.text or "",
        tags=list(c.tags or []),
        primary_media_id=primary_media_id,
        status="idea",
        hourly_rate=user.settings.hourly_rate if user.settings else None,
    )
    db.add(p)
    db.flush()
    if mat:
        db.add(ProjectMaterial(
            user_id=user.id,
            project_id=p.id,
            material_id=mat.id,
            planned_qty=Decimal(0),
            unit=mat.base_unit,
        ))
    if pat:
        db.add(ProjectPattern(
            user_id=user.id,
            project_id=p.id,
            pattern_id=pat.id,
            cost_share=None,
        ))
    if it.url:
        note_text = f"{it.title}\n{it.url}".strip() if (it.title or "").strip() else it.url
        db.add(JournalEntry(
            user_id=user.id,
            project_id=p.id,
            kind="note",
            text=note_text,
            media_ids=[str(it.media_id)] if it.media_id else [],
        ))
    elif it.media_id:
        db.add(JournalEntry(
            user_id=user.id,
            project_id=p.id,
            kind="photo",
            text=it.title or "",
            media_ids=[str(it.media_id)],
        ))
    elif it.text:
        db.add(JournalEntry(
            user_id=user.id,
            project_id=p.id,
            kind="note",
            text=it.text,
            media_ids=[],
        ))
    db.commit()
    return ser(p, project_extra(db, p))


# ---------------------------------------------------------------- patterns
def _parse_usage_meters(text: str) -> Decimal | None:
    if not text:
        return None
    vals: list[Decimal] = []
    for raw in re.findall(r"\d+(?:[.,]\d+)?", text):
        try:
            d = Decimal(raw.replace(",", "."))
            if Decimal(0) < d <= Decimal(100):
                vals.append(d)
        except (InvalidOperation, ValueError):
            pass
    return max(vals) if vals else None


def _serialize_patterns_bulk(db: Session, user_id: uuid.UUID, rows: list[Pattern]) -> list[dict]:
    if not rows:
        return []
    media_ids = list({
        mid
        for p in rows
        for mid in (p.primary_media_id, p.pdf_media_id)
        if mid is not None
    })
    media_map: dict[uuid.UUID, MediaAsset] = {}
    for chunk in _chunked(media_ids, 400):
        for asset in db.execute(select(MediaAsset).where(MediaAsset.id.in_(chunk), ~MediaAsset.archived)).scalars().all():
            media_map[asset.id] = asset
    pat_ids = [p.id for p in rows]
    proj_counts: dict[uuid.UUID, int] = {}
    for chunk in _chunked(pat_ids, 400):
        for pid, cnt in db.execute(
            select(ProjectPattern.pattern_id, func.count(ProjectPattern.id))
            .join(Project, Project.id == ProjectPattern.project_id)
            .where(ProjectPattern.user_id == user_id, ProjectPattern.pattern_id.in_(chunk), ~Project.archived)
            .group_by(ProjectPattern.pattern_id)
        ).all():
            proj_counts[pid] = int(cnt)
    out = []
    for p in rows:
        cover_asset = media_map.get(p.primary_media_id) if p.primary_media_id else None
        legacy_pdf = cover_asset if (cover_asset and cover_asset.kind != "image") else None
        if legacy_pdf:
            cover_asset = None
        pdf_asset = (media_map.get(p.pdf_media_id) if p.pdf_media_id else None) or legacy_pdf
        parsed = _parse_usage_meters(p.recommended_usage or "")
        out.append(ser(p, {
            "primary_media_url": f"/api/v1/media/{cover_asset.id}/content?v=2&variant=thumb" if cover_asset else None,
            "primary_media_kind": cover_asset.kind if cover_asset else (pdf_asset.kind if pdf_asset else None),
            "primary_media_content_url": (
                f"/api/v1/media/{pdf_asset.id}/content"
                if pdf_asset
                else (f"/api/v1/media/{cover_asset.id}/content" if cover_asset else None)
            ),
            "pdf_media_id": str(pdf_asset.id) if pdf_asset else None,
            "pdf_media_url": f"/api/v1/media/{pdf_asset.id}/content" if pdf_asset else None,
            "pdf_original_name": pdf_asset.original_name if pdf_asset else None,
            "projects_count": proj_counts.get(p.id, 0),
            "parsed_usage_m": float(parsed) if parsed is not None else None,
        }))
    return out


@router.get("/patterns")
def list_patterns(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(Pattern).where(Pattern.user_id == user.id, ~Pattern.archived).order_by(Pattern.created_at.desc())
    if request.query_params.get("project_type"):
        stmt = stmt.where(Pattern.project_type == request.query_params["project_type"])
    rows = db.execute(stmt).scalars().all()
    q = (request.query_params.get("q") or "").strip().lower()
    if q:
        rows = [
            p for p in rows
            if q in p.name.lower()
            or q in (p.author or "").lower()
            or q in (p.project_type or "").lower()
            or q in (p.sizes or "").lower()
            or q in (p.notes or "").lower()
        ]
    return _serialize_patterns_bulk(db, user.id, rows)


@router.get("/patterns/{item_id}")
def get_pattern_ep(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    pat = own(db, Pattern, user.id, item_id, "Выкройка")
    base = _serialize_patterns_bulk(db, user.id, [pat])[0]
    links = db.execute(
        select(ProjectPattern, Project)
        .join(Project, Project.id == ProjectPattern.project_id)
        .where(ProjectPattern.user_id == user.id, ProjectPattern.pattern_id == pat.id, ~Project.archived)
        .order_by(Project.created_at.desc())
    ).all()
    proj_media_ids = list({proj.primary_media_id for _lk, proj in links if proj.primary_media_id})
    proj_media_set: set[uuid.UUID] = set()
    if proj_media_ids:
        for mid, in db.execute(select(MediaAsset.id).where(MediaAsset.id.in_(proj_media_ids), MediaAsset.kind == "image", ~MediaAsset.archived)).all():
            proj_media_set.add(mid)
    projects_out = [
        {
            "id": str(proj.id),
            "link_id": str(lk.id),
            "name": proj.name,
            "status": proj.status,
            "created_at": proj.created_at.isoformat() if proj.created_at else None,
            "cost_share": float(lk.cost_share) if lk.cost_share is not None else None,
            "primary_media_url": (
                f"/api/v1/media/{proj.primary_media_id}/content?v=2&variant=thumb"
                if (proj.primary_media_id and proj.primary_media_id in proj_media_set)
                else None
            ),
        }
        for lk, proj in links
    ]

    needed = _parse_usage_meters(pat.recommended_usage or "")
    mats = db.execute(
        select(Material).where(Material.user_id == user.id, ~Material.archived, Material.base_unit == "m")
    ).scalars().all()
    extras_map = materials_extra_bulk(db, user.id, mats)
    matching: list[dict] = []
    for m in mats:
        ex = extras_map[m.id]
        free_q = float(ex["free_qty"])
        if free_q <= 0:
            continue
        if needed is not None and free_q < float(needed) - 1e-6:
            continue
        fits_single = True if needed is None else float(ex["max_free_piece"]) >= float(needed) - 1e-6
        fits_width = (
            True
            if not pat.recommended_width_mm
            else bool(m.width_mm and m.width_mm >= pat.recommended_width_mm)
        )
        matching.append({
            "id": str(m.id),
            "name": m.name,
            "free_qty": free_q,
            "max_free_piece": ex["max_free_piece"],
            "pieces_count": ex["pieces_count"],
            "width_mm": m.width_mm,
            "unit_cost": ex["unit_cost"],
            "primary_media_url": ex["primary_media_url"],
            "fits_single_piece": fits_single,
            "fits_width": fits_width,
        })
    matching.sort(key=lambda x: (1 if x["fits_single_piece"] else 0, 1 if x["fits_width"] else 0, x["free_qty"]), reverse=True)
    return {
        **base,
        "projects": projects_out,
        "matching_materials": matching[:8],
    }


@router.post("/patterns")
def create_pattern(body: PatternIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = body.model_dump()
    data["primary_media_id"] = uq(data.get("primary_media_id"))
    data["pdf_media_id"] = uq(data.get("pdf_media_id"))
    pat = Pattern(user_id=user.id, **data)
    db.add(pat)
    db.commit()
    return _serialize_patterns_bulk(db, user.id, [pat])[0]


@router.patch("/patterns/{item_id}")
def patch_pattern(item_id: str, body: PatternIn, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    pat = own(db, Pattern, user.id, item_id, "Выкройка")
    for k, v in body.model_dump().items():
        if v is not None or k in ("primary_media_id", "pdf_media_id", "purchase_cost", "recommended_width_mm"):
            if k in ("primary_media_id", "pdf_media_id"):
                v = uq(v)
            setattr(pat, k, v)
    pat.version += 1
    db.commit()
    return _serialize_patterns_bulk(db, user.id, [pat])[0]


@router.post("/patterns/{item_id}/to-project")
def pattern_to_project(item_id: str, body: PatternToProjectIn, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    pat = own(db, Pattern, user.id, item_id, "Выкройка")
    cover_id = None
    if pat.primary_media_id:
        asset = db.get(MediaAsset, pat.primary_media_id)
        if asset and asset.kind == "image" and not asset.archived:
            cover_id = asset.id
    proj_name = (body.name or "").strip() or pat.name
    p = Project(
        user_id=user.id,
        name=proj_name,
        project_type=pat.project_type or "Прочее",
        size=body.size or "",
        primary_media_id=cover_id,
        status="planned",
        hourly_rate=user.settings.hourly_rate if user.settings else None,
    )
    db.add(p)
    db.flush()
    db.add(ProjectPattern(
        user_id=user.id,
        project_id=p.id,
        pattern_id=pat.id,
        cost_share=body.cost_share,
    ))
    if body.material_id:
        mat = own(db, Material, user.id, body.material_id, "Материал")
        qty = body.planned_qty if (body.planned_qty is not None and body.planned_qty > 0) else (
            _parse_usage_meters(pat.recommended_usage or "") or Decimal(0)
        )
        db.add(ProjectMaterial(
            user_id=user.id,
            project_id=p.id,
            material_id=mat.id,
            planned_qty=qty,
            unit=mat.base_unit,
        ))
    db.commit()
    return ser(p, project_extra(db, p))


@router.delete("/patterns/{item_id}")
def delete_pattern(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    pat = own(db, Pattern, user.id, item_id, "Выкройка")
    pat.archived = True
    pat.archived_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- media
@router.post("/media/upload")
async def upload_media(file: UploadFile = File(...), owner_type: str | None = None,
                       owner_id: str | None = None,
                       replace_primary: bool = False,
                       db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = await file.read()
    # В потоке: сжатие большого фото на полсекунды остановило бы сервер для всех
    asset = await run_in_threadpool(process_upload, user.id, data, file.filename or "upload",
                                    owner_type=owner_type, owner_id=uq(owner_id))
    db.add(asset)
    db.flush()
    if owner_type == "pattern" and owner_id:
        pat = db.get(Pattern, uq(owner_id))
        if pat and pat.user_id == user.id:
            if asset.kind == "pdf":
                pat.pdf_media_id = asset.id
                if pat.primary_media_id:
                    old_primary = db.get(MediaAsset, pat.primary_media_id)
                    if old_primary and old_primary.kind == "pdf":
                        pat.primary_media_id = None
            else:
                pat.primary_media_id = asset.id
    else:
        primary_model = {"material": Material, "project": Project, "collection": Collection}.get(owner_type or "")
        if primary_model and owner_id:
            obj = db.get(primary_model, uq(owner_id))
            if obj and getattr(obj, "user_id", None) == user.id and (
                replace_primary or not getattr(obj, "primary_media_id", None)
            ):
                obj.primary_media_id = asset.id
    db.commit()
    return ser(asset, {"url": f"/api/v1/media/{asset.id}/content?v=2&variant=thumb"})


@router.get("/media")
def list_media(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stmt = select(MediaAsset).where(MediaAsset.user_id == user.id)
    if request.query_params.get("include_archived") != "true":
        stmt = stmt.where(~MediaAsset.archived)
    if request.query_params.get("owner_type"):
        stmt = stmt.where(MediaAsset.owner_type == request.query_params["owner_type"])
    if request.query_params.get("owner_id"):
        stmt = stmt.where(MediaAsset.owner_id == uq(request.query_params["owner_id"]))
    rows = db.execute(stmt.order_by(MediaAsset.created_at.desc())).scalars().all()
    return [ser(r, {"url": f"/api/v1/media/{r.id}/content?v=2&variant=thumb"}) for r in rows]


@router.get("/media/{item_id}/content")
def media_content(item_id: str, request: Request, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    asset = own(db, MediaAsset, user.id, item_id, "Файл")
    variant = request.query_params.get("variant", "full")
    path = media_path(user.id, asset, variant)
    if not path.exists():
        raise err("not_found", "Файл не найден на диске", 404)
    cache_hdr = {"Cache-Control": "private, max-age=31536000, immutable"}
    accel_prefix = get_settings().media_accel_prefix
    # MCP вызывает маршрут внутри процесса, мимо nginx: ему нужны сами байты
    if accel_prefix and not request.headers.get("x-no-accel"):
        resolved = path.resolve()
        base = get_settings().media_dir.resolve()
        if not resolved.is_relative_to(base):
            raise err("not_found", "Файл не найден на диске", 404)
        rel = resolved.relative_to(base).as_posix()
        return Response(
            status_code=200,
            media_type=asset.mime,
            headers={"X-Accel-Redirect": f"{accel_prefix}/{rel}"},
        )
    return FileResponse(path, media_type=asset.mime, headers=cache_hdr)


def _next_active_media_id(
    db: Session, user_id: uuid.UUID, owner_type: str, owner_id: uuid.UUID, *, kind: str | None = None
) -> uuid.UUID | None:
    stmt = select(MediaAsset.id).where(
        MediaAsset.user_id == user_id,
        MediaAsset.owner_type == owner_type,
        MediaAsset.owner_id == owner_id,
        ~MediaAsset.archived,
    )
    if kind:
        stmt = stmt.where(MediaAsset.kind == kind)
    return db.execute(stmt.order_by(MediaAsset.sort_order, MediaAsset.created_at)).scalars().first()


def _detach_archived_media(db: Session, user_id: uuid.UUID, asset: MediaAsset) -> None:
    for m in db.execute(select(Material).where(Material.user_id == user_id, Material.primary_media_id == asset.id)).scalars().all():
        m.primary_media_id = _next_active_media_id(db, user_id, "material", m.id, kind="image")
    for p in db.execute(select(Project).where(Project.user_id == user_id, Project.primary_media_id == asset.id)).scalars().all():
        p.primary_media_id = _next_active_media_id(db, user_id, "project", p.id, kind="image")
    for col in db.execute(select(Collection).where(Collection.user_id == user_id, Collection.cover_media_id == asset.id)).scalars().all():
        col.cover_media_id = None
    for pat in db.execute(select(Pattern).where(Pattern.user_id == user_id, Pattern.primary_media_id == asset.id)).scalars().all():
        pat.primary_media_id = _next_active_media_id(db, user_id, "pattern", pat.id, kind="image")
    for pat in db.execute(select(Pattern).where(Pattern.user_id == user_id, Pattern.pdf_media_id == asset.id)).scalars().all():
        pat.pdf_media_id = _next_active_media_id(db, user_id, "pattern", pat.id, kind="pdf")


@router.delete("/media/{item_id}")
def delete_media(item_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    asset = own(db, MediaAsset, user.id, item_id, "Файл")
    asset.archived = True
    asset.archived_at = datetime.now(UTC)
    db.flush()
    _detach_archived_media(db, user.id, asset)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- unified soft trash
TRASH_MODELS: dict[str, tuple[type, str]] = {
    "material": (Material, "Материал"),
    "project": (Project, "Изделие"),
    "order": (Order, "Заказ"),
    "client": (Client, "Клиент"),
    "pattern": (Pattern, "Выкройка"),
    "collection": (Collection, "Доска идей"),
    "collection_item": (CollectionItem, "Идея"),
    "media": (MediaAsset, "Фото или файл"),
    "expense": (ProjectExpense, "Расход"),
    "journal": (JournalEntry, "Запись дневника"),
    "shopping": (ShoppingItem, "Покупка"),
    "category": (Category, "Категория"),
    "storage_location": (StorageLocation, "Место хранения"),
    "work_stage": (WorkStage, "Этап"),
}

TRASH_PURGE_ORDER = (
    "collection_item",
    "expense",
    "journal",
    "shopping",
    "media",
    "order",
    "project",
    "material",
    "pattern",
    "collection",
    "client",
    "category",
    "storage_location",
    "work_stage",
)


def _trash_ts(obj) -> str | None:
    dt = getattr(obj, "archived_at", None) or getattr(obj, "updated_at", None) or getattr(obj, "created_at", None)
    return dt.isoformat() if dt else None


def _reattach_restored_media(db: Session, user_id: uuid.UUID, asset: MediaAsset) -> None:
    if not asset.owner_type or not asset.owner_id:
        return
    if asset.owner_type == "material":
        obj = db.get(Material, asset.owner_id)
        if obj and obj.user_id == user_id and asset.kind == "image" and obj.primary_media_id is None:
            obj.primary_media_id = asset.id
    elif asset.owner_type == "project":
        obj = db.get(Project, asset.owner_id)
        if obj and obj.user_id == user_id and asset.kind == "image" and obj.primary_media_id is None:
            obj.primary_media_id = asset.id
    elif asset.owner_type == "collection":
        obj = db.get(Collection, asset.owner_id)
        if obj and obj.user_id == user_id and asset.kind == "image" and obj.cover_media_id is None:
            obj.cover_media_id = asset.id
    elif asset.owner_type == "pattern":
        obj = db.get(Pattern, asset.owner_id)
        if obj and obj.user_id == user_id:
            if asset.kind == "pdf" and obj.pdf_media_id is None:
                obj.pdf_media_id = asset.id
            elif asset.kind == "image" and obj.primary_media_id is None:
                obj.primary_media_id = asset.id


def _purge_media(db: Session, user_id: uuid.UUID, asset: MediaAsset) -> list[Path]:
    """Убирает запись и ссылки на неё. Файлы удаляет вызывающий после commit: если он не пройдёт, фото останутся."""
    for table in Base.metadata.sorted_tables:
        for fk in table.foreign_keys:
            if fk.column.table is MediaAsset.__table__:
                db.execute(table.update().where(fk.parent == asset.id).values({fk.parent.name: None}))
    db.delete(asset)
    db.flush()
    folder = get_settings().media_dir / str(user_id)
    return [folder / n for n in {asset.filename, asset.thumb_filename, thumb_name_for(asset.filename)} if n]


def _purge_orphan_media(db: Session, user_id: uuid.UUID) -> list[Path]:
    """Владельца удалили навсегда, а его фото остались бы занимать место без единого способа их убрать."""
    used = {uq(i) for ids in db.execute(select(JournalEntry.media_ids).where(JournalEntry.user_id == user_id)).scalars()
            for i in ids or []}
    for table in Base.metadata.sorted_tables:
        for fk in table.foreign_keys:
            if fk.column.table is MediaAsset.__table__:
                used.update(db.execute(select(fk.parent).where(table.c.user_id == user_id, fk.parent.is_not(None))).scalars())
    gone: list[Path] = []
    for kind in ("material", "project", "pattern", "collection"):
        alive = set(db.execute(select(TRASH_MODELS[kind][0].id).where(TRASH_MODELS[kind][0].user_id == user_id)).scalars())
        for asset in db.execute(select(MediaAsset).where(
                MediaAsset.user_id == user_id, MediaAsset.owner_type == kind)).scalars().all():
            # У доски нет своей галереи: фото без карточки нигде не видно. Час запаса на фото, которое ещё прикрепляют
            loose = kind == "collection" and not asset.archived and (
                inv.aware(asset.created_at) < datetime.now(UTC) - timedelta(hours=1))
            if asset.id not in used and (asset.owner_id not in alive or loose):
                gone += _purge_media(db, user_id, asset)
    return gone


def _trash_owner_label(db: Session, user_id: uuid.UUID, owner_type: str | None, owner_id) -> str:
    if not owner_type or not owner_id:
        return ""
    model_map = {
        "material": ("Материал", Material),
        "project": ("Изделие", Project),
        "collection": ("Доска", Collection),
        "pattern": ("Выкройка", Pattern),
    }
    entry = model_map.get(owner_type)
    if not entry:
        return ""
    label, cls = entry
    obj = db.get(cls, owner_id)
    if obj and getattr(obj, "user_id", None) == user_id:
        return f"{label} - {obj.name}"
    return label


@router.get("/trash")
def list_trash(request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    filter_kind = (request.query_params.get("kind") or "").strip()
    if filter_kind and filter_kind not in TRASH_MODELS:
        raise err("invalid_trash_kind", f"Неизвестный тип записи: {filter_kind}", 400)

    proj_names: dict[uuid.UUID, str] = {}
    col_names: dict[uuid.UUID, str] = {}
    counts: dict[str, int] = {}
    all_items: list[dict] = []

    def _proj_name(pid):
        if not pid:
            return ""
        if pid not in proj_names:
            p = db.get(Project, pid)
            proj_names[pid] = p.name if (p and p.user_id == user.id) else ""
        return proj_names[pid]

    def _col_name(cid):
        if not cid:
            return ""
        if cid not in col_names:
            c = db.get(Collection, cid)
            col_names[cid] = c.name if (c and c.user_id == user.id) else ""
        return col_names[cid]

    for kind, (model, label) in TRASH_MODELS.items():
        rows = db.execute(select(model).where(model.user_id == user.id, model.archived.is_(True))).scalars().all()
        if rows:
            counts[kind] = len(rows)
        if filter_kind and filter_kind != kind:
            continue
        for r in rows:
            thumb_url = None
            title = label
            subtitle = label
            if kind == "material":
                title = r.name
                subtitle = label
                thumb_url = primary_media_url(db, r.primary_media_id)
            elif kind == "project":
                title = r.name
                subtitle = r.project_type or label
                thumb_url = primary_media_url(db, r.primary_media_id)
            elif kind == "order":
                title = r.client_name
                subtitle = f"{label} - {r.total_price:.0f} {r.currency}" if r.total_price is not None else label
            elif kind == "client":
                title = r.name
                subtitle = r.contact or label
            elif kind == "pattern":
                title = r.name
                subtitle = r.project_type or label
                thumb_url = primary_media_url(db, r.primary_media_id)
            elif kind == "collection":
                title = r.name
                subtitle = label
                thumb_url = primary_media_url(db, r.cover_media_id)
            elif kind == "collection_item":
                title = r.title or (r.text[:60] if r.text else label)
                cname = _col_name(r.collection_id)
                subtitle = f"{label} - {cname}" if cname else label
                if r.media_id:
                    thumb_url = f"/api/v1/media/{r.media_id}/content?v=2&variant=thumb"
            elif kind == "media":
                title = r.original_name or ("PDF" if r.kind == "pdf" else "Фото")
                owner_lbl = _trash_owner_label(db, user.id, r.owner_type, r.owner_id)
                subtitle = f"{label} - {owner_lbl}" if owner_lbl else label
                if r.kind == "image":
                    thumb_url = f"/api/v1/media/{r.id}/content?v=2&variant=thumb"
            elif kind == "expense":
                title = r.name
                pname = _proj_name(r.project_id)
                amt = f"{float(money(Decimal(r.amount))):g} {r.currency}"
                subtitle = f"{pname} - {amt}" if pname else amt
            elif kind == "journal":
                title = (r.text or label).strip()[:80] or label
                pname = _proj_name(r.project_id)
                subtitle = f"{label} - {pname}" if pname else label
            elif kind == "shopping":
                title = r.name
                subtitle = f"{label} - {float(r.qty):g} {r.unit}" if r.qty is not None else label
            else:
                title = r.name
                subtitle = label
            all_items.append({
                "id": str(r.id),
                "kind": kind,
                "title": title,
                "subtitle": subtitle,
                "thumb_url": thumb_url,
                "archived_at": _trash_ts(r),
            })

    all_items.sort(key=lambda x: x["archived_at"] or "", reverse=True)
    total = sum(counts.values())
    return {"items": all_items, "total": total, "counts": counts}


@router.post("/trash/{kind}/{item_id}/restore")
def restore_trash_item(kind: str, item_id: str, db: Session = Depends(get_db),
                       user: User = Depends(get_current_user)):
    entry = TRASH_MODELS.get(kind)
    if not entry:
        raise err("invalid_trash_kind", f"Неизвестный тип записи: {kind}", 400)
    model, label = entry
    obj = own(db, model, user.id, item_id, label)
    obj.archived = False
    obj.archived_at = None
    if hasattr(obj, "version") and isinstance(obj.version, int):
        obj.version += 1
    if kind == "project" and obj.status == "archived":
        obj.status = "completed" if obj.completed_at else "idea"
    elif kind == "expense":
        proj = db.get(Project, obj.project_id)
        if proj and proj.user_id == user.id:
            db.flush()
            refresh_cost_snapshot_if_completed(db, user_id=user.id, project=proj)
    elif kind == "media":
        db.flush()
        _reattach_restored_media(db, user.id, obj)
    elif kind == "collection_item":
        col = db.get(Collection, obj.collection_id)
        if col and col.user_id == user.id and col.archived:
            col.archived = False
            col.archived_at = None
    db.commit()
    return {"ok": True, "kind": kind, "id": str(obj.id)}


def _purge_trash_children(db: Session, user_id: uuid.UUID, kind: str, obj) -> None:
    if kind == "collection":
        for ci in db.execute(
            select(CollectionItem).where(
                CollectionItem.user_id == user_id,
                CollectionItem.collection_id == obj.id,
            )
        ).scalars().all():
            db.delete(ci)
        delete_board_links(db, user_id, obj.id)
        db.flush()
    elif kind == "order":
        for op in db.execute(
            select(OrderProject).where(OrderProject.order_id == obj.id)
        ).scalars().all():
            db.delete(op)
        for e in db.execute(select(ProjectExpense).where(ProjectExpense.order_id == obj.id)).scalars().all():
            if obj.assignee_paid:
                e.order_id = None  # деньги швее отданы, расход остаётся и правится как обычный
            else:
                db.delete(e)
        db.execute(delete(OrderPayment).where(OrderPayment.order_id == obj.id))
        db.execute(delete(OrderVisit).where(OrderVisit.order_id == obj.id))
        db.flush()


def _purge_from_trash(db: Session, user: User, kind: str, obj) -> list[Path]:
    if kind == "media":
        return _purge_media(db, user.id, obj)
    touched = []
    if kind == "expense":
        touched = [obj.project_id]
    elif kind == "order":
        touched = list(db.execute(select(ProjectExpense.project_id).where(ProjectExpense.order_id == obj.id)).scalars())
    with db.begin_nested():
        _purge_trash_children(db, user.id, kind, obj)
        db.delete(obj)
        db.flush()
    for pid in touched:
        if project := db.get(Project, pid):
            refresh_cost_snapshot_if_completed(db, user_id=user.id, project=project)
    return []


@router.delete("/trash/{kind}/{item_id}")
def purge_trash_item(kind: str, item_id: str, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user)):
    entry = TRASH_MODELS.get(kind)
    if not entry:
        raise err("invalid_trash_kind", f"Неизвестный тип записи: {kind}", 400)
    model, label = entry
    obj = own(db, model, user.id, item_id, label)
    if not obj.archived:
        raise err("not_in_trash", "Сначала перенесите запись в корзину", 400)
    try:
        gone = _purge_from_trash(db, user, kind, obj)
    except IntegrityError:
        raise err("trash_in_use", "Нельзя удалить навсегда: запись используется в истории учёта", 409)
    gone += _purge_orphan_media(db, user.id)
    db.commit()
    for path in gone:
        path.unlink(missing_ok=True)
    return {"ok": True}


@router.delete("/trash")
def empty_trash(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    deleted = 0
    kept = 0
    gone: list[Path] = []
    for kind in TRASH_PURGE_ORDER:
        model, _ = TRASH_MODELS[kind]
        rows = db.execute(select(model).where(model.user_id == user.id, model.archived.is_(True))).scalars().all()
        for obj in rows:
            try:
                gone += _purge_from_trash(db, user, kind, obj)
                deleted += 1
            except IntegrityError:
                kept += 1
    gone += _purge_orphan_media(db, user.id)
    db.commit()
    for path in gone:
        path.unlink(missing_ok=True)
    return {"ok": True, "deleted": deleted, "kept": kept}


# ---------------------------------------------------------------- shopping
def deficit_items(db: Session, user: User, *, include_costs: bool = True) -> list[dict]:
    by_material: dict[str, dict] = {}
    by_temp: dict[str, dict] = {}
    projects = db.execute(select(Project).where(
        Project.user_id == user.id,
        Project.status.notin_(["completed", "cancelled", "archived"]))).scalars().all()
    if not projects:
        return []
    proj_ids = [p.id for p in projects]
    proj_set = set(proj_ids)
    proj_by_id = {p.id: p for p in projects}

    pms_by_proj: dict[uuid.UUID, list[ProjectMaterial]] = defaultdict(list)
    res_by_pm_key: dict[tuple[uuid.UUID, uuid.UUID], Decimal] = defaultdict(Decimal)
    cons_by_pm_key: dict[tuple[uuid.UUID, uuid.UUID], Decimal] = defaultdict(Decimal)
    reserved_total_by_mat: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    mat_ids_set: set[uuid.UUID] = set()
    for chunk in _chunked(proj_ids, 400):
        for pm in db.execute(
            select(ProjectMaterial).where(ProjectMaterial.project_id.in_(chunk))
        ).scalars().all():
            pms_by_proj[pm.project_id].append(pm)
            if pm.material_id and Decimal(pm.planned_qty or 0) > 0:
                mat_ids_set.add(pm.material_id)
        for pid, mid, csum in db.execute(
            select(
                inv.MaterialConsumption.project_id,
                inv.MaterialConsumption.material_id,
                func.coalesce(func.sum(inv.MaterialConsumption.actual_qty), 0),
            ).where(
                inv.MaterialConsumption.project_id.in_(chunk),
            ).group_by(inv.MaterialConsumption.project_id, inv.MaterialConsumption.material_id)
        ).all():
            if mid is not None:
                cons_by_pm_key[(pid, mid)] = Decimal(csum or 0)

    # Один запрос по активным резервам покрывает и резерв на изделие, и общий резерв по материалу
    for pid, mid, rqty in db.execute(
        select(
            StockReservation.project_id,
            StockReservation.material_id,
            StockReservation.qty,
        ).where(
            StockReservation.user_id == user.id,
            StockReservation.status == "active",
        )
    ).all():
        q_dec = Decimal(rqty or 0)
        if pid in proj_set:
            res_by_pm_key[(pid, mid)] += q_dec
        if mid in mat_ids_set:
            reserved_total_by_mat[mid] += q_dec

    mat_ids = list(mat_ids_set)
    mat_map: dict[uuid.UUID, Material] = {}
    actual_by_mat: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    last_cost: dict[tuple[uuid.UUID, str], Decimal] = {}
    for chunk in _chunked(mat_ids, 400):
        if include_costs:
            for m in db.execute(select(Material).where(Material.id.in_(chunk))).scalars().all():
                mat_map[m.id] = m
        for mid, mtype, qty in db.execute(
            select(StockMovement.material_id, StockMovement.type, StockMovement.qty).where(
                StockMovement.user_id == user.id,
                StockMovement.material_id.in_(chunk),
            )
        ).all():
            if mtype in ("reserve", "release_reserve"):
                continue
            delta = (
                Decimal(qty)
                if (mtype in inv.INCREASE_TYPES or mtype == "adjustment")
                else (-Decimal(qty) if mtype in inv.DECREASE_TYPES else Decimal(0))
            )
            if delta:
                actual_by_mat[mid] += delta
        if include_costs:
            # Цена для покупки: плановая из изделия, иначе цена последней партии
            for b in db.execute(
                select(MaterialBatch).where(
                    MaterialBatch.user_id == user.id,
                    MaterialBatch.material_id.in_(chunk),
                    MaterialBatch.unit_cost.is_not(None),
                ).order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)
            ).scalars().all():
                last_cost[(b.material_id, b.unit)] = Decimal(b.unit_cost)
    planned_cost: dict[tuple[uuid.UUID, str], Decimal] = {}

    for p in projects:
        planned_by_mat: dict[uuid.UUID, tuple[Decimal, str]] = {}
        for pm in pms_by_proj.get(p.id, []):
            qty = Decimal(pm.planned_qty or 0)
            if qty <= 0:
                continue
            if pm.material_id:
                cur_qty, cur_unit = planned_by_mat.get(pm.material_id, (Decimal(0), pm.unit))
                planned_by_mat[pm.material_id] = (cur_qty + qty, cur_unit)
                if pm.planned_unit_cost is not None:
                    planned_cost.setdefault((pm.material_id, pm.unit), Decimal(pm.planned_unit_cost))
            elif pm.temp_name:
                key = f"{pm.temp_name.strip().lower()}:{pm.unit}"  # штуки с метрами не складываем
                entry = by_temp.setdefault(key, {
                    "auto_key": f"deficit:temp:{key}", "name": pm.temp_name,
                    "material_id": None, "qty": Decimal(0), "unit": pm.unit,
                    "material_type": "fabric" if pm.unit == "m" else "accessory",
                    "width_mm": None, "projects": [], "project_links": [], "project_id": str(p.id)})
                entry["qty"] += qty
                if entry.get("unit_cost") is None and pm.planned_unit_cost is not None and pm.unit == entry["unit"]:
                    entry["unit_cost"] = float(pm.planned_unit_cost)
                entry["_free"] = Decimal(0)
                if p.name not in entry["projects"]:
                    entry["projects"].append(p.name)
                if not any(pl["id"] == str(p.id) for pl in entry["project_links"]):
                    entry["project_links"].append({"id": str(p.id), "name": p.name, "qty": float(qty)})
        for mat_id, (planned, unit) in planned_by_mat.items():
            reserved = res_by_pm_key.get((p.id, mat_id), Decimal(0))
            consumed = cons_by_pm_key.get((p.id, mat_id), Decimal(0))
            uncovered = planned - reserved - consumed
            if uncovered <= 0:
                continue
            free = actual_by_mat.get(mat_id, Decimal(0)) - reserved_total_by_mat.get(mat_id, Decimal(0))
            entry = by_material.setdefault(str(mat_id), {
                "auto_key": f"deficit:material:{mat_id}", "name": "",
                "material_id": str(mat_id), "qty": Decimal(0),
                "unit": unit, "material_type": "fabric", "width_mm": None,
                "projects": [], "project_links": [], "project_id": str(proj_by_id[p.id].id)})
            m = mat_map.get(mat_id)
            entry["name"] = m.name if m else "Материал"
            entry["unit"] = m.base_unit if m else unit
            entry["material_type"] = m.material_type if m else "fabric"
            entry["width_mm"] = m.width_mm if m else None
            cost_key = (mat_id, entry["unit"])
            cost = planned_cost.get(cost_key, last_cost.get(cost_key))
            entry["unit_cost"] = float(cost) if cost is not None else None
            entry["qty"] += uncovered
            entry["_free"] = free
            if p.name not in entry["projects"]:
                entry["projects"].append(p.name)
            if not any(pl["id"] == str(p.id) for pl in entry["project_links"]):
                entry["project_links"].append({"id": str(p.id), "name": p.name, "qty": float(uncovered)})
    out = []
    for e in list(by_material.values()) + list(by_temp.values()):
        need = e["qty"] - e.pop("_free")
        if need > 0:
            e["qty"] = float(need)
            e["source"] = "deficit"
            e.setdefault("unit_cost", None)
            out.append(e)
    return out


def _shopping_badge_summary(db: Session, user: User) -> dict:
    manual_needed = int(db.execute(
        select(func.count(ShoppingItem.id)).where(
            ShoppingItem.user_id == user.id,
            ~ShoppingItem.archived,
            ShoppingItem.status != "purchased",
        )
    ).scalar_one())
    return {"count": manual_needed + len(deficit_items(db, user, include_costs=False))}


@router.get("/shopping/summary")
def shopping_summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _shopping_badge_summary(db, user)


def _onboarding_progress(
    db: Session,
    user: User,
    *,
    has_materials: bool | None = None,
) -> dict:
    if has_materials is None:
        has_materials = (
            db.execute(
                select(Material.id).where(Material.user_id == user.id, ~Material.archived).limit(1)
            ).first()
            is not None
        )
    has_projects = (
        db.execute(
            select(Project.id).where(Project.user_id == user.id, ~Project.archived).limit(1)
        ).first()
        is not None
    )
    has_collections = (
        db.execute(
            select(Collection.id).where(Collection.user_id == user.id, ~Collection.archived).limit(1)
        ).first()
        is not None
    )
    return {
        "has_materials": has_materials,
        "has_projects": has_projects,
        "has_collections": has_collections,
        "has_hourly_rate": user.settings.hourly_rate is not None,
    }


@router.get("/onboarding/progress")
def get_onboarding_progress(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _onboarding_progress(db, user)


@router.post("/onboarding/demo")
def seed_onboarding_demo(
    body: DemoSeedIn | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    lang = body.lang if body else "ru"
    demo_ids = create_demo_data(db, user, lang=lang)
    return {"demo_ids": demo_ids, "settings": ser(user.settings)}


@router.delete("/onboarding/demo")
def remove_onboarding_demo(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    res = clear_demo_data(db, user)
    return {**res, "settings": ser(user.settings)}


@router.get("/bootstrap")
def app_bootstrap(
    include_materials: bool = True,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if db.info.get("staff"):
        return {"me": me(db=db, user=user), "active_session": None, "orders_summary": _orders_badge_summary(db, user.id),
                "shopping_summary": {"count": 0}, "categories": [], "materials": None, "onboarding_progress": None}
    materials_page = (
        _query_materials_page(db, user, page=1, size=48, sort="created_desc")
        if include_materials
        else None
    )
    has_materials = bool(materials_page and materials_page.get("total")) if include_materials else None
    return {
        "me": me(db=db, user=user),
        "active_session": get_active_session(db=db, user=user),
        "orders_summary": _orders_badge_summary(db, user.id),
        "shopping_summary": _shopping_badge_summary(db, user),
        "categories": list_categories(db=db, user=user, include_archived=False),
        "materials": materials_page,
        "onboarding_progress": _onboarding_progress(db, user, has_materials=has_materials),
    }


@router.get("/shopping")
def list_shopping(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.execute(select(ShoppingItem).where(ShoppingItem.user_id == user.id, ~ShoppingItem.archived)).scalars().all()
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
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is not None or k in ("material_id", "project_id", "qty", "estimated_cost"):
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
    item.archived = True
    item.archived_at = datetime.now(UTC)
    item.auto_key = None
    db.commit()
    return {"ok": True}


def fallback_unit_cost(db: Session, user: User, material: Material, project_id, unit: str):
    """Цена, если клиент её не прислал (старая вкладка, офлайн-очередь): без цены партия занижает себестоимость."""
    if project_id:
        planned = db.execute(select(ProjectMaterial.planned_unit_cost).where(
            ProjectMaterial.user_id == user.id,
            ProjectMaterial.project_id == uq(project_id),
            ProjectMaterial.material_id == material.id,
            ProjectMaterial.unit == unit,
            ProjectMaterial.planned_unit_cost.is_not(None))).scalars().first()
        if planned is not None:
            return planned
    return db.execute(select(MaterialBatch.unit_cost).where(
        MaterialBatch.user_id == user.id,
        MaterialBatch.material_id == material.id,
        MaterialBatch.unit == unit,
        MaterialBatch.unit_cost.is_not(None),
    ).order_by(MaterialBatch.purchased_at.desc(), MaterialBatch.created_at.desc())).scalars().first()


def do_purchase(db: Session, user: User, body: PurchaseIn, shopping_item=None):
    material = None
    if body.material_id:
        material = inv.get_material(db, user.id, uq(body.material_id))
    else:
        name = (body.name or (shopping_item.name if shopping_item else "")).strip()
        if not name:
            raise err("invalid_purchase", "Укажите название материала")
        material = db.execute(select(Material).where(
            Material.user_id == user.id, Material.name == name, Material.base_unit == body.unit,
            ~Material.archived).order_by(Material.created_at)).scalars().first()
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
                if (pm.temp_name or "").strip().lower() == target_name and pm.unit == material.base_unit:
                    pm.material_id = material.id
                    # Цена до покупки была прикидкой: от старой можно продать дешевле ткани
                    if body.unit_cost is not None:
                        pm.planned_unit_cost = body.unit_cost
        db.flush()
    cuts = []
    if material.material_type == "fabric" and body.unit == "m" and body.width_mm:
        cuts = [{"length_mm": int(Decimal(body.qty) * 1000), "width_mm": body.width_mm}]
    unit_cost = body.unit_cost
    if unit_cost is None:
        unit_cost = fallback_unit_cost(db, user, material, body.project_id, body.unit)
    shares = [(uq(body.project_id), Decimal(body.qty))] if body.project_id and body.reserve_for_project else []
    if shares:
        deficit = next((e for e in deficit_items(db, user, include_costs=False)
                        if e["material_id"] == str(material.id)), None)
        if deficit:
            # Покупка закрывает нехватку сразу нескольких изделий: каждому столько, сколько нужно, срочным первыми
            deadlines = dict(db.execute(select(OrderProject.project_id, Order.deadline).join(
                Order, Order.id == OrderProject.order_id).where(Order.user_id == user.id)).all())
            left, shares = Decimal(body.qty), []
            for link in sorted(deficit["project_links"],
                               key=lambda x: inv.aware(deadlines.get(uq(x["id"]))) or datetime.max.replace(tzinfo=UTC)):
                share = min(left, Decimal(str(link["qty"])))
                if share > 0:
                    shares.append((uq(link["id"]), share))
                    left -= share
    batch = inv.receive_batch(db, user_id=user.id, material=material, qty=Decimal(body.qty),
                              unit=body.unit, unit_cost=unit_cost, cuts=cuts, currency=own_currency(user))
    for proj_id, share in shares:
        pm = db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == proj_id,
            ProjectMaterial.material_id == material.id)).scalars().first()
        inv.create_reservation(db, user_id=user.id, project_id=proj_id,
                               material=material, qty=share, unit=body.unit,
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
    if item.status == "purchased":
        raise err("already_purchased", "Эта покупка уже отмечена", 409)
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
    tz = user_tz(user)
    now = datetime.now(tz)
    start = None
    if period == "day":
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    elif period == "week":
        start = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    elif period == "month":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "quarter":
        start = now.replace(month=((now.month - 1) // 3) * 3 + 1, day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "year":
        start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    def _parse_period_dt(raw: str, end_of_day: bool = False) -> datetime:
        val = raw.strip()
        try:
            dt = datetime.fromisoformat(val)
        except ValueError as exc:
            raise err("invalid_period", "Некорректный формат даты периода", 400) from exc
        if end_of_day and len(val) == 10:
            dt = dt.replace(hour=23, minute=59, second=59)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=tz)
        return dt

    if period == "custom" and request.query_params.get("from"):
        start = _parse_period_dt(request.query_params["from"])
    end = None
    if period == "custom" and request.query_params.get("to"):
        end = _parse_period_dt(request.query_params["to"], end_of_day=True)
    if start is not None and end is not None and start > end:
        start, end = end, start
    def in_period(dt):
        if not dt:
            return start is None and end is None
        aware_dt = inv.aware(dt)
        return (start is None or aware_dt >= start) and (end is None or aware_dt <= end)

    materials = db.execute(select(Material).where(Material.user_id == user.id, ~Material.archived)).scalars().all()
    cat_map = {
        c.id: c.name
        for c in db.execute(select(Category).where(Category.user_id == user.id)).scalars().all()
    }
    all_batches = db.execute(
        select(MaterialBatch).where(MaterialBatch.user_id == user.id)
        .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)
    ).scalars().all()
    batches_by_mat: dict[uuid.UUID, list[MaterialBatch]] = defaultdict(list)
    for b in all_batches:
        batches_by_mat[b.material_id].append(b)
    all_active_res = db.execute(
        select(StockReservation).where(
            StockReservation.user_id == user.id,
            StockReservation.status == "active",
        )
    ).scalars().all()
    res_by_mat: dict[uuid.UUID, list[StockReservation]] = defaultdict(list)
    for r in all_active_res:
        res_by_mat[r.material_id].append(r)

    all_movements = db.execute(
        select(
            StockMovement.material_id,
            StockMovement.batch_id,
            StockMovement.type,
            StockMovement.qty,
            StockMovement.unit_cost_snapshot,
            StockMovement.created_at,
        ).where(StockMovement.user_id == user.id)
    ).all()
    actual_by_mat: dict[uuid.UUID, Decimal] = defaultdict(Decimal)
    actual_by_batch: dict[tuple[uuid.UUID, uuid.UUID], Decimal] = defaultdict(Decimal)
    last_move_by_mat: dict[uuid.UUID, datetime] = {}
    purchases_by_month: dict[str, float] = defaultdict(float)
    consumed_value = Decimal(0)
    for mid, bid, mtype, qty, ucost, created_at in all_movements:
        if created_at:
            prev = last_move_by_mat.get(mid)
            if prev is None or inv.aware(created_at) > inv.aware(prev):
                last_move_by_mat[mid] = created_at
        if mtype == "receipt" and in_period(created_at) and ucost is not None:
            key = inv.aware(created_at).astimezone(tz).strftime("%Y-%m")
            purchases_by_month[key] += float(Decimal(qty) * Decimal(ucost))
        if mtype == "consumption" and in_period(created_at) and ucost is not None:
            consumed_value += Decimal(qty) * Decimal(ucost)
        if mtype == "return" and in_period(created_at) and ucost is not None:
            consumed_value -= Decimal(qty) * Decimal(ucost)
        if mtype in ("reserve", "release_reserve"):
            continue
        delta = Decimal(qty) if (mtype in inv.INCREASE_TYPES or mtype == "adjustment") else (-Decimal(qty) if mtype in inv.DECREASE_TYPES else Decimal(0))
        if delta:
            actual_by_mat[mid] += delta
            if bid:
                actual_by_batch[(mid, bid)] += delta

    media_ids = list({m.primary_media_id for m in materials if m.primary_media_id})
    existing_media: set[uuid.UUID] = set()
    if media_ids:
        existing_media = set(
            db.execute(select(MediaAsset.id).where(MediaAsset.id.in_(media_ids), ~MediaAsset.archived)).scalars().all()
        )

    inventory_value = Decimal(0)
    reserved_value = Decimal(0)
    fabric_metres = Decimal(0)
    fabric_reserved_metres = Decimal(0)
    fabric_free_metres = Decimal(0)
    out_of_stock_count = 0
    by_category: dict[str, int] = defaultdict(int)
    stale_days = query_number(request, "stale_days", 180)
    stale = []
    for m in materials:
        by_category[cat_map.get(m.category_id, "Без категории") if m.category_id else "Без категории"] += 1
        mat_batches = batches_by_mat.get(m.id, [])
        batch_cost_map: dict[uuid.UUID, Decimal] = {}
        for b in mat_batches:
            qty = actual_by_batch.get((m.id, b.id), Decimal(0))
            if b.unit_cost is not None:
                batch_cost_map[b.id] = Decimal(b.unit_cost)
                if qty > 0:
                    inventory_value += qty * Decimal(b.unit_cost)
        fifo_cost = next((Decimal(b.unit_cost) for b in mat_batches if b.unit_cost is not None), None)
        mat_reserved = Decimal(0)
        for res in res_by_mat.get(m.id, []):
            mat_reserved += Decimal(res.qty)
            unit_c = batch_cost_map.get(res.batch_id) if res.batch_id else None
            if unit_c is None:
                unit_c = fifo_cost
            if unit_c is not None:
                reserved_value += Decimal(res.qty) * unit_c
        actual_mat = actual_by_mat.get(m.id, Decimal(0))
        if actual_mat <= 0:
            out_of_stock_count += 1
        if m.material_type == "fabric" and m.base_unit == "m":
            fabric_metres += actual_mat
            fabric_reserved_metres += mat_reserved
            fabric_free_metres += max(Decimal(0), actual_mat - mat_reserved)
        ref = inv.aware(last_move_by_mat.get(m.id)) or inv.aware(m.created_at)
        if actual_mat > 0 and ref and (now - ref).days > stale_days:
            media_url = (
                f"/api/v1/media/{m.primary_media_id}/content?v=2&variant=thumb"
                if m.primary_media_id and m.primary_media_id in existing_media
                else None
            )
            stale.append({**ser(m), "primary_media_url": media_url,
                          "days_unused": (now - ref).days})
    projects = db.execute(select(Project).where(Project.user_id == user.id)).scalars().all()
    # Убрали в архив, но сшито: из отчёта оно не пропадает
    completed = [p for p in projects if (p.status == "completed" or (p.status == "archived" and p.completed_at)) and in_period(p.completed_at or p.created_at)]
    completed_ids = {p.id for p in completed}
    all_snaps = db.execute(select(ProjectCostSnapshot).where(ProjectCostSnapshot.user_id == user.id)).scalars().all()
    snaps = [s for s in all_snaps if s.project_id in completed_ids]
    # Снимки прежних версий считали незаписанную работу нулём, такие изделия пересчитываем
    snap_by_proj = {s.project_id: s for s in snaps if "fact_materials" in (s.breakdown or {})}
    old_costs = projects_cost_bulk(db, user.id, [p for p in completed if p.id not in snap_by_proj])
    totals = [Decimal(s.total_cost) for s in snap_by_proj.values()] + [
        Decimal(str(c["actual_total"])) for c in old_costs.values()]
    avg_cost = sum(totals) / len(totals) if totals else None
    completed_sorted = sorted(
        completed,
        key=lambda p: inv.aware(p.completed_at or p.created_at) or datetime.min.replace(tzinfo=UTC),
        reverse=True,
    )
    all_sessions = db.execute(select(WorkSession).where(WorkSession.user_id == user.id)).scalars().all()
    sessions = [s for s in all_sessions if in_period(s.created_at)]
    total_seconds = sum(elapsed_seconds(s) for s in sessions)
    completed_seconds = sum(elapsed_seconds(s) for s in all_sessions if s.project_id in completed_ids)
    by_stage: dict[str, int] = defaultdict(int)
    for s in sessions:
        by_stage[s.stage_name or "Без этапа"] += elapsed_seconds(s)
    labor_value = sum((Decimal(elapsed_seconds(s)) / Decimal(3600) * Decimal(s.hourly_rate)
                       for s in sessions if s.hourly_rate is not None), Decimal(0))
    active_order_statuses = ("new", "confirmed", "waiting_materials", "in_work", "ready")
    all_orders = db.execute(select(Order).where(Order.user_id == user.id)).scalars().all()
    non_archived_orders = [o for o in all_orders if not o.archived]
    non_cancelled_orders = [o for o in non_archived_orders if o.status != "cancelled"]
    active_orders = [o for o in non_archived_orders if o.status in active_order_statuses]
    active_revenue = sum(
        (Decimal(o.total_price) for o in active_orders if o.total_price is not None),
        Decimal(0),
    )
    overdue_orders = [
        o for o in active_orders if is_overdue(o, now)
    ]
    orders_balance_due = sum(
        (balance_due(o) or Decimal(0) for o in non_cancelled_orders),
        Decimal(0),
    )
    # Архив прячет заказ из списка, но не отменяет сделанную работу и полученные деньги
    period_orders = [o for o in all_orders if in_period(o.created_at) and o.status != "cancelled"
                     and (not o.archived or o.status == "issued")]
    orders_issued = sum(1 for o in period_orders if o.status == "issued")
    orders_revenue = sum(
        (Decimal(o.total_price) for o in period_orders if o.total_price is not None),
        Decimal(0),
    )
    # Деньги считаем по дате оплаты, и удержанная предоплата отменённого заказа тоже получена
    kept_orders = {o.id: o for o in all_orders}
    period_payments: list[dict] = []
    shown_by_method: dict[str, int] = defaultdict(int)
    paid_by_method: dict[str, Decimal] = defaultdict(Decimal)
    for pay in db.execute(select(OrderPayment).where(OrderPayment.user_id == user.id)
                          .order_by(OrderPayment.paid_at.desc(), OrderPayment.created_at.desc())).scalars().all():
        if pay.order_id in kept_orders and in_period(pay.paid_at):
            paid_by_method[pay.method or ""] += Decimal(pay.amount)
            # Кассу сверяют по строкам; за долгий период всё есть в выгрузке
            shown_by_method[pay.method or ""] += 1
            if shown_by_method[pay.method or ""] <= 100:
                paid_order = kept_orders[pay.order_id]
                period_payments.append({
                    "id": str(pay.id), "order_id": str(paid_order.id), "number": paid_order.number,
                    "client_name": paid_order.client_name, "amount": float(money(pay.amount)),
                    "method": pay.method or "", "author": pay.author, "paid_at": inv.aware(pay.paid_at).isoformat()})
    orders_paid = sum(paid_by_method.values(), Decimal(0))
    orders_for_extras = list({o.id: o for o in [*period_orders, *active_orders]}.values())
    order_links: list[OrderProject] = []
    if orders_for_extras:
        for chunk in _chunked([o.id for o in orders_for_extras], 400):
            order_links.extend(
                db.execute(
                    select(OrderProject)
                    .where(OrderProject.order_id.in_(chunk))
                    .order_by(OrderProject.sort_order, OrderProject.created_at)
                ).scalars().all()
            )
    proj_by_id_all = {p.id: p for p in projects}
    unsnapshotted = [
        p for p in completed_sorted[:3]
        if not (snap_by_proj.get(p.id) and isinstance(snap_by_proj[p.id].breakdown, dict))
    ]
    cost_projects_map: dict[uuid.UUID, Project] = {p.id: p for p in unsnapshotted}
    for ln in order_links:
        lp = proj_by_id_all.get(ln.project_id)
        if lp:
            cost_projects_map[lp.id] = lp
    all_costs = (
        projects_cost_bulk(
            db,
            user.id,
            list(cost_projects_map.values()),
            currency=user.settings.currency if user.settings else "KZT",
            preloaded_sessions=all_sessions,
            preloaded_materials={m.id: m for m in materials},
            preloaded_batches=all_batches,
            preloaded_reservations=all_active_res,
        )
        if cost_projects_map
        else {}
    )
    completed_projects_summary = []
    for p in completed_sorted[:3]:
        snap = snap_by_proj.get(p.id)
        if snap and isinstance(snap.breakdown, dict):
            total_c = float(money(Decimal(str(snap.total_cost))))
            mat_c = float(money(Decimal(str(snap.breakdown["fact_materials"]))))
            lab_c = float(money(Decimal(str(snap.breakdown["fact_labor"]))))
        else:
            pc = all_costs[p.id]
            total_c = float(money(Decimal(str(pc["actual_total"]))))
            mat_c = float(money(Decimal(str(pc["fact_materials"]))))
            lab_c = float(money(Decimal(str(pc["fact_labor"]))))
        completed_projects_summary.append({
            "id": str(p.id),
            "name": p.name,
            "total_cost": total_c,
            "material_cost": mat_c,
            "labor_cost": lab_c,
        })
    orders_profit = Decimal(0)
    orders_has_profit = False
    orders_profit_fact = Decimal(0)
    orders_has_profit_fact = False
    orders_profit_planned = Decimal(0)
    orders_has_profit_planned = False
    planned_profit_missing_hours = False
    missing_hours_project_ids: list[str] = []
    issued_orders_summary = []
    order_extras_by_id = orders_extra_bulk(
        db,
        user,
        orders_for_extras,
        preloaded_projects=proj_by_id_all,
        preloaded_snaps={s.project_id: s for s in all_snaps},
        preloaded_sessions=all_sessions,
        preloaded_materials={m.id: m for m in materials},
        preloaded_links=order_links,
        preloaded_cost_map=all_costs,
        preloaded_batches=all_batches,
        preloaded_reservations=all_active_res,
        include_media=False,
        include_clients=False,
    )
    for o in period_orders:
        ex = order_extras_by_id[o.id]
        has_cost_basis = ex["profit_basis"] == "snapshot" or (ex["planned_cost"] or 0) > 0
        if ex["profit"] is not None and has_cost_basis:
            pv = Decimal(str(ex["profit"]))
            orders_profit += pv
            orders_has_profit = True
            if ex["profit_basis"] == "snapshot":
                orders_profit_fact += pv
                orders_has_profit_fact = True
            else:
                orders_profit_planned += pv
                orders_has_profit_planned = True
                if ex.get("planned_labor_is_actual_only"):
                    planned_profit_missing_hours = True
                    for pid in ex.get("planned_labor_missing_project_ids") or []:
                        if pid not in missing_hours_project_ids:
                            missing_hours_project_ids.append(pid)
        if o.status == "issued" and len(issued_orders_summary) < 3:
            issued_orders_summary.append({
                "id": str(o.id),
                "client_name": o.client_name,
                "total_price": float(money(Decimal(o.total_price))) if o.total_price is not None else None,
                "profit": float(money(Decimal(str(ex["profit"])))) if (ex["profit"] is not None and has_cost_basis) else None,
                "profit_basis": ex["profit_basis"],
            })
    unplanned_active_orders = 0
    for o in active_orders:
        ex = order_extras_by_id[o.id]
        has_cost_basis = ex["profit_basis"] == "snapshot" or (ex["planned_cost"] or 0) > 0
        if not has_cost_basis:
            unplanned_active_orders += 1
    return {
        "currency": user.settings.currency if user.settings else "KZT",
        "inventory_value": float(money(inventory_value)),
        "reserved_value": float(money(reserved_value)),
        "free_inventory_value": float(money(max(Decimal(0), inventory_value - reserved_value))),
        "out_of_stock_count": out_of_stock_count,
        "fabric_metres": float(fabric_metres),
        "fabric_free_metres": float(fabric_free_metres),
        "fabric_reserved_metres": float(fabric_reserved_metres),
        "materials_total": len(materials),
        "by_category": dict(by_category),
        "active_projects": sum(1 for p in projects if p.status in ("in_progress", "planned", "waiting_materials", "paused")),
        "completed_projects": len(completed),
        "completed_projects_summary": completed_projects_summary,
        "avg_project_cost": float(money(avg_cost)) if avg_cost is not None else None,
        "total_work_seconds": total_seconds,
        "avg_project_seconds": int(completed_seconds / len(completed)) if completed else 0,
        "by_stage": dict(by_stage),
        "purchases_by_month": dict(sorted(purchases_by_month.items())),
        "consumed_material_value": float(money(consumed_value)),
        "labor_value": float(money(labor_value)),
        "stale_materials": stale,
        "orders": {
            "total": len(non_cancelled_orders),
            "active": len(active_orders),
            "active_revenue": float(money(active_revenue)),
            "overdue": len(overdue_orders),
            "unplanned_active_orders": unplanned_active_orders,
            "issued": orders_issued,
            "revenue": float(money(orders_revenue)),
            "paid": float(money(orders_paid)),
            "payments": period_payments,
            "paid_by_method": {k: float(money(v)) for k, v in paid_by_method.items() if v},
            "balance_due": float(money(orders_balance_due)),
            "profit": float(money(orders_profit)) if orders_has_profit else None,
            "profit_fact": float(money(orders_profit_fact)) if orders_has_profit_fact else None,
            "profit_planned": float(money(orders_profit_planned)) if orders_has_profit_planned else None,
            "planned_profit_missing_hours": planned_profit_missing_hours,
            "planned_profit_missing_hours_project_id": (
                missing_hours_project_ids[0] if len(missing_hours_project_ids) == 1 else None
            ),
            "issued_orders_summary": issued_orders_summary,
            "overdue_orders_summary": [
                {
                    "id": str(o.id),
                    "client_name": o.client_name,
                    "deadline": o.deadline.isoformat() if o.deadline else None,
                    "balance_due": float(money(balance_due(o)))
                    if o.total_price is not None else None,
                }
                for o in sorted(overdue_orders, key=lambda x: inv.aware(x.deadline) or datetime.max.replace(tzinfo=UTC))[:3]
            ],
        },
    }


# ---------------------------------------------------------------- CSV export
def plain_cell(v):
    """Текст, похожий на формулу, Excel выполнил бы при открытии. Телефоны и числа не трогаем."""
    if isinstance(v, str) and v[:1] in tuple("=+-@\t\r") and not re.fullmatch(r"[+-][\d\s().,-]*", v):
        return "'" + v
    return v


def _csv_response(rows: list[list], filename: str) -> Response:
    buf = io.StringIO()
    # Русский Excel ждёт точку с запятой и десятичную запятую, иначе всё ляжет в один столбец
    writer = csv.writer(buf, delimiter=";")
    writer.writerows([[inv.qty_text(round(Decimal(str(v)), 4), "").strip() if isinstance(v, (float, Decimal)) else plain_cell(v)
                       for v in row] for row in rows])
    # utf-8-sig: Excel корректно открывает кириллицу
    return Response(content=buf.getvalue().encode("utf-8-sig"), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


ORDER_STATUS_NAMES = {
    "new": "Новый", "confirmed": "Подтверждён", "waiting_materials": "Ожидает материалы", "in_work": "В работе",
    "ready": "Готов", "issued": "Выдан", "cancelled": "Отменён",
}
PAYMENT_METHOD_NAMES = {"": "", "cash": "Наличные", "card": "Карта", "transfer": "Перевод"}
MATERIAL_TYPE_NAMES = {
    "fabric": "Ткань", "accessory": "Фурнитура", "thread": "Нитки", "lining": "Подклад",
    "interfacing": "Дублирующий материал", "decorative": "Декор", "consumable": "Расходник", "other": "Прочее",
}
MOVEMENT_NAMES = {
    "receipt": "Поступление", "consumption": "Расход", "adjustment": "Правка остатка", "return": "Возврат",
    "reserve": "Отложено", "release_reserve": "Отложенное вернулось",
}


def stock_value(db: Session, user_id: uuid.UUID, m: Material) -> Decimal:
    """Остаток по ценам своих партий, а не по цене первой."""
    batches = db.execute(select(MaterialBatch).where(
        MaterialBatch.material_id == m.id, MaterialBatch.unit_cost.is_not(None))).scalars().all()
    return sum((max(Decimal(0), inv.actual_stock(db, user_id, m.id, b.id)) * Decimal(b.unit_cost)
                for b in batches), Decimal(0))


def _csv_date(dt: datetime | None, user: User) -> str:
    return inv.aware(dt).astimezone(user_tz(user)).strftime("%d.%m.%Y") if dt else ""


@router.get("/export/materials.csv")
def export_materials_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Название", "Тип", "Единица", "Фактический остаток", "Отложено", "Свободно",
             "Цена за единицу", "Стоимость остатка", "Категория", "Архив"]]
    materials = db.execute(select(Material).where(Material.user_id == user.id)).scalars().all()
    extras = materials_extra_bulk(db, user.id, materials)
    for m in materials:
        extra = extras[m.id]
        cat = db.get(Category, m.category_id) if m.category_id else None
        rows.append([m.name, MATERIAL_TYPE_NAMES.get(m.material_type, m.material_type), inv.UNIT_NAMES.get(m.base_unit, m.base_unit), extra["actual_qty"],
                     extra["reserved_qty"], extra["free_qty"], extra["unit_cost"] or "",
                     money(stock_value(db, user.id, m)),
                     cat.name if cat else "", "да" if m.archived else "нет"])
    return _csv_response(rows, "materials.csv")


@router.get("/export/stock-movements.csv")
def export_movements_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Дата", "Операция", "Материал", "Количество", "Единица", "Цена за единицу",
             "Изделие", "Поставщик", "Комментарий"]]
    for mv in db.execute(select(StockMovement).where(StockMovement.user_id == user.id)
                         .order_by(StockMovement.created_at)).scalars().all():
        material = db.get(Material, mv.material_id)
        project = db.get(Project, mv.project_id) if mv.project_id else None
        batch = db.get(MaterialBatch, mv.batch_id) if mv.batch_id else None
        rows.append([_csv_date(mv.created_at, user), MOVEMENT_NAMES.get(mv.type, mv.type),
                     material.name if material else "", float(mv.qty), inv.UNIT_NAMES.get(mv.unit, mv.unit),
                     float(mv.unit_cost_snapshot) if mv.unit_cost_snapshot is not None else "",
                     project.name if project else "", batch.supplier if batch and mv.type == "receipt" else "", mv.comment])
    return _csv_response(rows, "stock-movements.csv")


@router.get("/export/projects.csv")
def export_projects_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Название", "Тип", "Статус", "Создано", "Завершено", "Рабочее время, ч",
             "Фактическая себестоимость"]]
    projects = db.execute(select(Project).where(Project.user_id == user.id).order_by(Project.created_at)).scalars().all()
    costs = projects_cost_bulk(db, user.id, projects)
    for p in projects:
        cost = costs[p.id]
        rows.append([p.name, p.project_type, STATUS_NAMES.get(p.status, p.status),
                     _csv_date(p.created_at, user), _csv_date(p.completed_at, user),
                     round(cost["actual_duration_seconds"] / 3600, 2), cost["actual_total"]])
    return _csv_response(rows, "projects.csv")


@router.get("/export/orders.csv")
def export_orders_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Номер", "Клиент", "Контакт", "Адрес", "Заказ", "Количество", "Исполнитель", "Сдельно за штуку", "Сдельно всего", "Сдельно выплачено", "Статус", "Создан", "Срок", "Цена за штуку", "Цена", "Оплачено", "Долг",
             "Валюта", "Заметки", "Архив"]]
    for o in db.execute(select(Order).where(Order.user_id == user.id).order_by(Order.created_at)).scalars().all():
        rows.append([o.number or "", o.client_name, o.contact, o.address, o.description, o.quantity, o.assignee,
                     Decimal(o.assignee_rate) if o.assignee_rate is not None else "", piecework_due(o), Decimal(o.assignee_paid or 0),
                     ORDER_STATUS_NAMES.get(o.status, o.status),
                     _csv_date(o.created_at, user), _csv_date(o.deadline, user),
                     money(Decimal(o.total_price) / (o.quantity or 1)) if o.total_price is not None else "",
                     Decimal(o.total_price) if o.total_price is not None else "", Decimal(o.prepayment or 0),
                     balance_due(o) if o.total_price is not None else "", o.currency, o.notes,
                     "да" if o.archived else "нет"])
    return _csv_response(rows, "orders.csv")


@router.get("/export/payments.csv")
def export_payments_csv(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = [["Дата", "Номер заказа", "Клиент", "Контакт", "Заказ", "Сумма", "Валюта", "Способ", "Кто принял", "Комментарий"]]
    for pay, o in db.execute(select(OrderPayment, Order).join(Order, Order.id == OrderPayment.order_id)
                             .where(OrderPayment.user_id == user.id).order_by(OrderPayment.paid_at)).all():
        rows.append([_csv_date(pay.paid_at, user), o.number or "", o.client_name, o.contact, o.description, Decimal(pay.amount),
                     o.currency, PAYMENT_METHOD_NAMES.get(pay.method, pay.method), pay.author, pay.note])
    return _csv_response(rows, "payments.csv")


@router.post("/media/reorder")
def reorder_media(body: dict, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    for idx, mid in enumerate(body.get("ids") or []):
        asset = own(db, MediaAsset, user.id, mid, "Файл")
        asset.sort_order = idx
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- backup
BAD_BACKUP = "Файл повреждён или это не копия из Лапки"
MAX_BACKUP_JSON = 50 * 1024 * 1024
BACKUP_TABLES = [
    UserSettings, Category, StorageLocation, Tag, MediaAsset, Material, MaterialBatch,
    FabricCut, Project, ProjectMaterial, StockMovement, StockReservation, WorkStage,
    WorkSession, ProjectExpense, MaterialConsumption, ProjectCostSnapshot, Collection,
    CollectionItem, Pattern, ProjectPattern, JournalEntry, ShoppingItem, Client, Order, OrderProject,
    OrderPayment, OrderVisit, PinterestBoardLink, PinterestSyncedPin,
]


def dump_row(row) -> dict:
    out = {}
    for col in row.__table__.columns:
        v = getattr(row, col.name)
        out[col.name] = str(v) if isinstance(v, (uuid.UUID, datetime)) else (
            float(v) if isinstance(v, Decimal) else v)
    return out


@router.get("/backup/status")
def backup_status(user: User = Depends(get_current_user)):
    settings = get_settings()
    engine = "postgresql" if settings.database_url.startswith("postgresql") else "sqlite"
    auto_dir = settings.auto_backup_dir
    last_auto_backup_at = None
    backup_count = 0
    if auto_dir and auto_dir.exists():
        dirs = [p for p in auto_dir.iterdir() if p.is_dir() and p.name.startswith("swatch-")]
        backup_count = len(dirs)
        latest_file = auto_dir / "latest.json"
        if latest_file.exists():
            try:
                latest_data = json.loads(latest_file.read_text(encoding="utf-8"))
                last_auto_backup_at = latest_data.get("created_at")
            except Exception:
                last_auto_backup_at = None
    try:
        interval_hours = max(1, int(os.getenv("BACKUP_INTERVAL_SECONDS", "86400")) // 3600)
    except ValueError:
        interval_hours = 24
    return {
        "storage_engine": engine,
        "media_dir": str(settings.media_dir),
        "media_used_bytes": media_used(user.id),
        "import_pending": any(IMPORT_DIR.glob(f"{user.id}-*.part")),
        "media_quota_bytes": settings.media_quota_bytes,
        "auto_backup_enabled": bool(auto_dir),
        "auto_backup_interval_hours": interval_hours,
        "auto_backup_includes": ["database", "media"],
        "last_auto_backup_at": last_auto_backup_at,
        "backup_count": backup_count,
        "offsite_backup_enabled": settings.offsite_backup_enabled,
        "offsite_backup_bucket": settings.offsite_backup_bucket if settings.offsite_backup_enabled else None,
    }


@router.get("/backup/export")
def backup_export(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    data = {"format": "swatch-backup-v1", "exported_at": datetime.now(UTC).isoformat(),
            "currency": user.settings.currency if user.settings else "KZT", "tables": {},
            "studio_name": user.display_name, "mcp": active_token_names(db, user.id), "pinterest": has_pinterest(db, user.id),
            "staff": [{"username": x.username, "display_name": x.display_name} for x in db.execute(
                select(User).where(User.owner_id == user.id).order_by(User.created_at)).scalars()]}
    # Во временный файл, а не в память: большой архив уронил бы сервер для всех
    archive = tempfile.TemporaryFile()  # noqa: SIM115  закроется, когда ответ уйдёт
    media_dir = get_settings().media_dir / str(user.id)
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
        for model in BACKUP_TABLES:
            rows = db.execute(select(model).where(model.user_id == user.id)).scalars().all()
            data["tables"][model.__tablename__] = [dump_row(r) for r in rows]
        zf.writestr("backup.json", json.dumps(data, ensure_ascii=False, indent=1))
        if media_dir.exists():
            for f in media_dir.iterdir():
                if f.is_file():
                    zf.write(f, f"media/{f.name}")
    size = archive.tell()
    archive.seek(0)
    digest = hashlib.file_digest(archive, "sha256").hexdigest()
    archive.seek(0)
    return StreamingResponse(iter(lambda: archive.read(1 << 20), b""), media_type="application/zip", headers={
        "Content-Disposition": 'attachment; filename="swatch-backup.zip"',
        "Content-Length": str(size),
        "X-Checksum-Sha256": digest})


IMPORT_DIR = Path(tempfile.gettempdir()) / "lapka-import"


def import_file(user_id: uuid.UUID, key: str) -> Path:
    # Не в папке с фото: незаконченная загрузка не должна попасть ни в квоту, ни в резервную копию.
    # key: отпечаток файла, по нему загрузка продолжается после закрытой вкладки
    return IMPORT_DIR / f"{user_id}-{key}.part"


def drop_imports(user_id: uuid.UUID) -> None:
    for old in IMPORT_DIR.glob("*.part"):
        if old.name.startswith(str(user_id)) or old.stat().st_mtime < time.time() - 86400:
            old.unlink(missing_ok=True)


def write_import_chunk(user_id: uuid.UUID, key: str, offset: int, data: bytes) -> int:
    path = import_file(user_id, key)
    if offset == 0:
        IMPORT_DIR.mkdir(parents=True, exist_ok=True)
        drop_imports(user_id)  # на мастерскую одна незаконченная загрузка
    size = path.stat().st_size if path.exists() else 0
    if not 0 <= offset <= size:
        raise err("import_restart", "Загрузка копии прервалась. Начните заново", 409)
    if offset + len(data) > get_settings().media_quota_bytes + MAX_BACKUP_JSON:
        raise err("media_quota", "Место для фото и файлов закончилось. Удалите лишнее и очистите корзину", 413)
    with path.open("r+b" if offset else "wb") as f:
        # Повтор куска после обрыва ложится на то же место
        f.seek(offset)
        f.write(data)
        f.truncate()
    return offset + len(data)


ImportKey = Annotated[str, Query(pattern="^[0-9a-f]{0,64}$")]


@router.get("/backup/import/chunk")
def backup_import_progress(key: ImportKey, user: User = Depends(get_current_user)):
    path = import_file(user.id, key)
    return {"size": path.stat().st_size if path.exists() else 0}


@router.put("/backup/import/chunk")
async def backup_import_chunk(request: Request, offset: int, key: ImportKey = "",
                              user: User = Depends(get_current_user)):
    """Копия приходит кусками: прокси обрывает любой запрос дольше минуты, целиком большая не успевает."""
    data = await request.body()
    return {"size": await run_in_threadpool(write_import_chunk, user.id, key, offset, data)}


@router.post("/backup/import")
async def backup_import(request: Request, key: ImportKey = "", db: Session = Depends(get_db),
                        user: User = Depends(get_current_user)):
    """Пустое тело: разобрать загруженное кусками. Непустое: вся копия в одном запросе."""
    data = await request.body()
    # В потоке: распаковка гигабайта остановила бы сервер для всех
    return await run_in_threadpool(import_backup, db, user, key, data)


def import_backup(db: Session, user: User, key: str, data: bytes) -> dict:
    path = import_file(user.id, key)
    if not data and not path.exists():
        raise err("import_restart", "Загрузка копии прервалась. Начните заново", 409)
    try:
        with io.BytesIO(data) if data else path.open("rb") as source:
            result = restore_backup(db, user, source)
    except ApiError:
        if not data:
            path.unlink(missing_ok=True)
        raise
    if not data:
        path.unlink(missing_ok=True)
    return result


def active_token_names(db: Session, user_id: uuid.UUID) -> list[str]:
    return list(db.execute(select(McpToken.name).where(
        McpToken.user_id == user_id, McpToken.revoked_at.is_(None)).distinct()).scalars())


def has_pinterest(db: Session, user_id: uuid.UUID) -> bool:
    return db.execute(select(PinterestConnection.id).where(PinterestConnection.user_id == user_id)).first() is not None


def restore_access(db: Session, user: User, payload: dict) -> dict:
    """Возвращает, что после переезда надо сделать руками.

    Паролей и токенов в копии нет намеренно: иначе её автор получил бы вход в мастерскую того, кто её импортирует.
    """
    if not user.display_name and payload.get("studio_name"):
        user.display_name = str(payload["studio_name"])[:120]
    added, taken = [], []
    for x in (payload.get("staff") or [])[:50]:
        username = str(x["username"]).strip()[:64]
        known = db.execute(select(User).where(User.username == username)).scalar_one_or_none()
        if known and known.owner_id != user.id:
            taken.append(username)
        elif not known and len(username) >= 2:
            # Пустой хеш не подходит ни к какому паролю: вход откроется, когда владелец задаст новый
            db.add(User(username=username, password_hash="", owner_id=user.id,
                        display_name=str(x.get("display_name") or username)[:120]))
            db.flush()
            added.append(username)
    have = active_token_names(db, user.id)
    return {"staff": added, "staff_taken": taken,
            "mcp": [str(n)[:200] for n in (payload.get("mcp") or [])[:50] if n not in have],
            "pinterest": bool(payload.get("pinterest")) and not has_pinterest(db, user.id)}


def backup_value(col, v):
    if v is None:
        return None
    if col.name in ("filename", "thumb_filename"):
        # Имя из чужого архива: путь с ../ или / вёл бы к файлам других мастерских и сервера
        return re.sub(r"[^\w.-]", "", str(v)).lstrip(".")
    if col.name == "mime" and v not in ("image/webp", "image/jpeg", "image/png", "application/pdf"):
        raise ValueError("недопустимый тип файла")  # text/html открылся бы страницей на нашем адресе
    if col.name == "board_url" and not is_allowed_pinterest_or_pinit_url(str(v)):
        return ""
    tname = type(col.type).__name__
    if "UUID" in tname.upper():
        return uq(v)
    if "DateTime" in tname:
        return datetime.fromisoformat(v)
    if "Numeric" in tname:
        return Decimal(str(v))
    return v


def finish_session_row(row: dict) -> None:
    """Таймер, который шёл в момент копии, приходит остановленным: второй идущий рядом с нынешним сломал бы запуск."""
    if row.get("status") in ("running", "paused"):
        seconds = int(row.get("accumulated_seconds") or 0)
        row.update(status="completed", accumulated_seconds=seconds, duration_seconds=seconds,
                   ended_at=row.get("started_at") or row.get("created_at"), started_at=None)


def category_depth(rows: dict, row_id: uuid.UUID) -> int:
    depth = 0
    while (row := rows.get(row_id)) and depth < 50:
        row_id, depth = uq(row.get("parent_id")), depth + 1
    return depth


def restore_rows(db: Session, user: User, tables: dict) -> dict:
    """Добавляет записи копии. Что уже есть в мастерской, не трогает; копия другого аккаунта поднимается и в новом."""
    insert = (postgresql if db.get_bind().dialect.name == "postgresql" else sqlite).insert
    same: dict[uuid.UUID, uuid.UUID] = {}  # запись из копии -> такая же, заведённая при регистрации
    imported = {}
    kept: set[uuid.UUID] = set()  # заказы и изделия, которые уже есть
    for model in BACKUP_TABLES:  # порядок важен: сначала то, на что ссылаются остальные
        rows = {uq(r["id"]): r for r in tables.get(model.__tablename__) or [] if r.get("id")}
        if not rows:
            continue
        ids = list(rows)
        for start in range(0, len(ids), 1000):
            for found, owner in db.execute(select(model.id, model.user_id).where(model.id.in_(ids[start:start + 1000]))):
                if owner != user.id:
                    raise err("backup_in_use", "Эти записи уже есть в другом аккаунте. Сначала удалите его", 409)
                del rows[found]
                if model in (Order, Project):
                    kept.add(found)
        # Оплату или расход у них удалили нарочно: вернувшаяся строка разошлась бы с остатком долга и ткани
        parent = {OrderPayment: "order_id", OrderVisit: "order_id", OrderProject: "order_id",
                  MaterialConsumption: "project_id"}.get(model)
        if parent:
            rows = {k: r for k, r in rows.items() if uq(r.get(parent)) not in kept}
        if model is WorkSession:
            for r in rows.values():
                finish_session_row(r)
        cols = [c for c in model.__table__.columns if c.name not in ("id", "user_id")]
        if model is UserSettings and user.settings:
            for row in rows.values():
                for c in cols:
                    # Знакомство с приложением второй раз не показываем
                    if c.name in row and c.name != "version" and not (c.name == "onboarding_done" and not row[c.name]):
                        setattr(user.settings, c.name, backup_value(c, row[c.name]))
            imported[model.__tablename__] = len(rows)
            continue
        ordered = list(rows)
        if model is Category:
            ordered.sort(key=partial(category_depth, rows))  # родитель раньше вложенных
        named, name = {}, "board_id" if model is PinterestBoardLink else "name"
        if model in (Category, StorageLocation, Tag, WorkStage, PinterestBoardLink):
            named = {(getattr(x, name), getattr(x, "parent_id", None)): x.id for x in db.execute(
                select(model).where(model.user_id == user.id)).scalars() if not getattr(x, "archived", False)}
        batches = defaultdict(list)
        for row_id in ordered:
            row = rows[row_id]
            values = {c.name: backup_value(c, row[c.name]) for c in cols if c.name in row}
            values = {k: same.get(v, v) if isinstance(v, uuid.UUID) else v for k, v in values.items()}
            if twin := named.get((values.get(name), values.get("parent_id"))):
                same[row_id] = twin
                continue
            batches[tuple(values)].append({"id": row_id, "user_id": user.id, **values})
        for batch in batches.values():
            # Повтор уникального ключа (например, изделие завершили заново) значит, что запись уже есть
            db.execute(insert(model).on_conflict_do_nothing(), batch)
        imported[model.__tablename__] = sum(map(len, batches.values()))
    return imported


def restore_backup(db: Session, user: User, source) -> dict:
    zf, files, folder = None, {}, get_settings().media_dir / str(user.id)
    try:
        is_zip = source.read(2) == b"PK"
        size = source.seek(0, os.SEEK_END)
        source.seek(0)
        if is_zip:
            zf = zipfile.ZipFile(source)
            # Размеры из оглавления: больше заявленного zipfile не распакует, так что zip-бомба сюда не пройдёт
            size = zf.getinfo("backup.json").file_size
        if size > MAX_BACKUP_JSON:
            raise ValueError("backup.json слишком большой")
        payload = json.loads(zf.read("backup.json") if zf else source.read())
        if zf:
            files = {Path(i.filename).name: i for i in zf.infolist()
                     if i.filename.startswith("media/") and not i.is_dir()
                     and not (folder / Path(i.filename).name).exists()}  # имена уникальны: что есть, то уже на месте
            check_quota(user.id, sum(i.file_size for i in files.values()))
    except ApiError:
        raise
    except Exception as exc:
        logger.warning("Backup import rejected: %s", exc)
        raise err("invalid_backup", BAD_BACKUP)
    if not isinstance(payload, dict) or payload.get("format") != "swatch-backup-v1":
        raise err("invalid_backup", BAD_BACKUP)
    try:
        imported = restore_rows(db, user, payload.get("tables") or {})
        todo = restore_access(db, user, payload)
        db.flush()
    except (SQLAlchemyError, ArithmeticError, AttributeError, KeyError, TypeError, ValueError) as exc:
        logger.warning("Backup import rejected: %s", exc)
        raise err("invalid_backup", BAD_BACKUP)
    backfill_payments(db, user.id)
    # Файлы до commit: если архив битый, записи без фото не сохранятся
    try:
        folder.mkdir(parents=True, exist_ok=True)
        for name, info in files.items():
            with zf.open(info) as src, (folder / name).open("wb") as dst:
                shutil.copyfileobj(src, dst)
        db.commit()
    except Exception as exc:
        for name in files:
            (folder / name).unlink(missing_ok=True)
        if isinstance(exc, zipfile.BadZipFile | zlib.error | EOFError):
            logger.warning("Backup import rejected: %s", exc)
            raise err("invalid_backup", BAD_BACKUP)
        raise
    return {"imported": imported, "todo": todo}


# ---------------------------------------------------------------- MCP tokens (cookie-only)
@router.get("/mcp/tokens")
def list_mcp_tokens(db: Session = Depends(get_db), user: User = Depends(get_current_user),
                    _cookie: None = Depends(require_cookie_session)):
    rows = db.execute(
        select(McpToken)
        .where(McpToken.user_id == user.id, McpToken.revoked_at.is_(None))
        .order_by(McpToken.created_at.desc())
    ).scalars().all()
    return [
        {
            "id": str(r.id),
            "name": r.name,
            "kind": r.kind,
            "token_prefix": r.token_prefix,
            "client_id": r.client_id,
            "scope": r.scope,
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "last_used_at": r.last_used_at.isoformat() if r.last_used_at else None,
            "expires_at": r.expires_at.isoformat() if r.expires_at else None,
        }
        for r in rows
    ]


@router.post("/mcp/tokens")
def create_mcp_token(body: McpTokenCreateIn, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user),
                     _cookie: None = Depends(require_cookie_session)):
    name = body.name.strip()
    if not name:
        raise err("validation_error", "Укажите название токена")
    raw = f"swt_{new_token()}"
    tok = McpToken(
        user_id=user.id,
        name=name,
        kind="personal",
        token_prefix=raw[:12],
        token_hash=token_hash(raw),
        scope="swatch:all",
    )
    db.add(tok)
    db.commit()
    db.refresh(tok)
    return {
        "id": str(tok.id),
        "name": tok.name,
        "kind": tok.kind,
        "token_prefix": tok.token_prefix,
        "token": raw,
        "created_at": tok.created_at.isoformat() if tok.created_at else None,
    }


@router.delete("/mcp/tokens/{token_id}")
def revoke_mcp_token(token_id: str, db: Session = Depends(get_db),
                     user: User = Depends(get_current_user),
                     _cookie: None = Depends(require_cookie_session)):
    tok = own(db, McpToken, user.id, token_id, "Токен")
    tok.revoked_at = datetime.now(UTC)
    db.commit()
    return {"ok": True}
