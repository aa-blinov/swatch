import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, Field


def _sane_year(at: datetime) -> datetime:
    if not 1970 <= at.year <= 2200:  # у краёв календаря падает любой перевод в местное время
        raise ValueError("Проверьте год в дате")
    return at


Moment = Annotated[datetime, AfterValidator(_sane_year)]


class LoginIn(BaseModel):
    username: str
    password: str
    email: str | None = None


class RegisterIn(BaseModel):
    username: str
    password: str
    email: str | None = None
    display_name: str = ""


class PasswordResetRequestIn(BaseModel):
    identifier: str


class PasswordResetConfirmIn(BaseModel):
    token: str
    new_password: str


class DeleteAccountIn(BaseModel):
    password: str


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str


class TestEmailIn(BaseModel):
    to: str


class SettingsPatch(BaseModel):
    display_name: str | None = None
    email: str | None = None
    currency: str | None = None
    timezone: str | None = None
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    theme: str | None = None
    length_unit: str | None = None
    width_unit: str | None = None
    project_types: list[str] | None = None
    long_session_warn_hours: int | None = Field(default=None, ge=1, le=1000)
    onboarding_done: bool | None = None
    work_mode: str | None = None
    requisites: str | None = Field(default=None, max_length=1000)
    markup: Decimal | None = Field(default=None, ge=0, le=10000)


class StaffIn(BaseModel):
    username: str = Field(max_length=64)
    password: str
    display_name: str = Field(default="", max_length=120)


class StaffPatch(BaseModel):
    password: str | None = None
    display_name: str | None = Field(default=None, max_length=120)


class WindowIn(BaseModel):
    name: str = Field(default="", max_length=80)
    width: float | None = Field(default=None, gt=0, le=100000)
    height: float | None = Field(default=None, gt=0, le=100000)


class PieceworkPayIn(BaseModel):
    order_ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
    undo: bool = False


class NameIn(BaseModel):
    name: str
    parent_id: str | None = None
    sort_order: int = 0


class BatchIn(BaseModel):
    qty: Decimal
    unit: str
    unit_cost: Decimal | None = Field(default=None, ge=0)
    currency: str = ""  # пусто: валюта из настроек мастерской
    supplier: str = ""
    purchased_at: Moment | None = None
    comment: str = ""
    cuts: list[dict[str, Any]] = Field(default_factory=list)


class CutIn(BaseModel):
    length_mm: int = Field(gt=0)
    width_mm: int = Field(ge=0)
    is_irregular: bool = False
    description: str = ""
    batch_id: str | None = None


class MaterialIn(BaseModel):
    name: str
    category_id: str | None = None
    material_type: str = "fabric"
    base_unit: str = "m"
    units_per_package: Decimal | None = None
    description: str = ""
    colors: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    manufacturer: str = ""
    sku: str = ""
    storage_location_id: str | None = None
    supplier: str = ""
    product_url: str = ""
    notes: str = ""
    fabric_type: str = ""
    composition: str = ""
    width_mm: int | None = None
    density_gm2: int | None = None
    stretch: str = ""
    stretch_direction: str = ""
    shrinkage_percent: Decimal | None = None
    repeat_mm: int | None = None
    transparency: str = ""
    season: str = ""
    care: str = ""
    decatized: bool = False
    cutting_notes: str = ""
    primary_media_id: str | None = None
    archived: bool | None = None


class QuickMaterialIn(BaseModel):
    name: str
    category_id: str | None = None
    material_type: str = "fabric"
    qty: Decimal | None = None
    unit: str = "m"
    unit_cost: Decimal | None = Field(default=None, ge=0)
    total_cost: Decimal | None = Field(default=None, ge=0)
    width_mm: int | None = None
    media_id: str | None = None
    cuts: list[dict[str, Any]] = Field(default_factory=list)


class ReservationIn(BaseModel):
    project_id: str
    material_id: str
    batch_id: str | None = None
    cut_id: str | None = None
    project_material_id: str | None = None
    qty: Decimal
    unit: str


class AdjustmentIn(BaseModel):
    material_id: str
    batch_id: str | None = None
    qty_delta: Decimal
    unit: str
    comment: str = ""
    idempotency_key: str | None = None


class ProjectIn(BaseModel):
    name: str
    project_type: str = "Прочее"
    size: str = ""
    description: str = ""
    status: str | None = None
    planned_deadline: Moment | None = None
    tags: list[str] = Field(default_factory=list)
    notes: str = ""
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    planned_duration_seconds: int | None = Field(default=None, ge=0, le=10**9)
    primary_media_id: str | None = None
    archived: bool | None = None


class ProjectPatch(BaseModel):
    name: str | None = None
    project_type: str | None = None
    size: str | None = None
    description: str | None = None
    status: str | None = None
    planned_deadline: Moment | None = None
    tags: list[str] | None = None
    notes: str | None = None
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    planned_duration_seconds: int | None = Field(default=None, ge=0, le=10**9)
    markup: Decimal | None = Field(default=None, ge=0, le=10000)
    primary_media_id: str | None = None
    archived: bool | None = None


class ProjectMaterialIn(BaseModel):
    material_id: str | None = None
    batch_id: str | None = None
    cut_id: str | None = None
    temp_name: str = ""
    planned_qty: Decimal = Field(default=Decimal(0), ge=0)
    unit: str = "m"
    planned_unit_cost: Decimal | None = Field(default=None, ge=0)
    comment: str = ""


class ConsumptionIn(BaseModel):
    material_id: str
    batch_id: str | None = None
    cut_id: str | None = None
    project_material_id: str | None = None
    actual_qty: Decimal
    waste_qty: Decimal = Field(default=Decimal(0), ge=0)
    unit: str | None = None
    idempotency_key: str | None = None


class CompleteIn(BaseModel):
    consumptions: list[ConsumptionIn] = Field(default_factory=list)
    # Только посчитать: то же завершение, но без записи
    preview: bool = False


class ExpenseIn(BaseModel):
    name: str
    amount: Decimal
    currency: str = ""  # пусто: валюта из настроек мастерской
    comment: str = ""


class SessionStartIn(BaseModel):
    project_id: str
    stage_id: str | None = None
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    at: Moment | None = None


class TimerEventIn(BaseModel):
    at: Moment | None = None


class SessionManualIn(BaseModel):
    project_id: str
    duration_seconds: int
    stage_id: str | None = None
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    comment: str = ""
    at: Moment | None = None


class SessionPatch(BaseModel):
    at: Moment | None = None
    duration_seconds: int | None = Field(default=None, gt=0, le=10**8)
    hourly_rate: Decimal | None = Field(default=None, ge=0)
    comment: str | None = None
    stage_id: str | None = None


class StageChangeIn(BaseModel):
    stage_id: str | None = None


class CollectionIn(BaseModel):
    name: str = ""
    description: str = ""
    tags: list[str] = Field(default_factory=list)
    cover_media_id: str | None = None
    archived: bool | None = None


class PinterestOAuthStartIn(BaseModel):
    return_to: str | None = None


class PinterestLinkCreateIn(BaseModel):
    board_id: str
    board_name: str
    board_privacy: str = "PUBLIC"
    board_url: str = ""
    collection_name: str | None = None
    auto_sync: bool = True


class PinterestPublicLinkCreateIn(BaseModel):
    url: str
    collection_name: str | None = None
    auto_sync: bool = True


class PinterestLinkPatchIn(BaseModel):
    auto_sync: bool | None = None


class PinterestSyncIn(BaseModel):
    limit: int = 20
    background: bool = False


class PinterestSyncAllIn(BaseModel):
    force: bool = False
    background: bool = False


class CollectionItemIn(BaseModel):
    kind: str
    ref_id: str | None = None
    media_id: str | None = None
    url: str = ""
    title: str = ""
    text: str = ""
    sort_order: int | None = None


class CollectionItemMoveIn(BaseModel):
    collection_id: str | None = None
    new_name: str = Field(default="", max_length=200)


class CollectionItemsMoveIn(CollectionItemMoveIn):
    item_ids: list[str] = Field(min_length=1, max_length=500)


class ReorderIn(BaseModel):
    item_ids: list[str]


class PatternIn(BaseModel):
    name: str
    project_type: str = ""
    author: str = ""
    sizes: str = ""
    purchase_cost: Decimal | None = Field(default=None, ge=0)
    recommended_usage: str = ""
    recommended_width_mm: int | None = None
    recommended_materials: str = ""
    url: str = ""
    instructions: str = ""
    notes: str = ""
    primary_media_id: str | None = None
    pdf_media_id: str | None = None


class PatternToProjectIn(BaseModel):
    name: str | None = None
    size: str = ""
    material_id: str | None = None
    planned_qty: Decimal | None = Field(default=None, ge=0)
    cost_share: Decimal | None = Field(default=None, ge=0)


class ProjectPatternSharePatch(BaseModel):
    cost_share: Decimal | None = Field(default=None, ge=0)


class ClientIn(BaseModel):
    name: str
    contact: str = ""
    measurements: dict[str, Any] = Field(default_factory=dict)
    notes: str = ""


class ClientPatch(BaseModel):
    name: str | None = None
    contact: str | None = None
    measurements: dict[str, Any] | None = None
    notes: str | None = None
    requisites: str | None = Field(default=None, max_length=1000)
    archived: bool | None = None


class ClientResolveIn(BaseModel):
    name: str
    contact: str = ""


class JournalIn(BaseModel):
    text: str = ""
    kind: str = "note"
    media_ids: list[str] = Field(default_factory=list)
    stage_id: str | None = None


class ShoppingIn(BaseModel):
    name: str
    material_id: str | None = None
    project_id: str | None = None
    qty: Decimal | None = None
    unit: str = "m"
    estimated_cost: Decimal | None = Field(default=None, ge=0)
    store: str = ""
    url: str = ""


class PurchaseIn(BaseModel):
    material_id: str | None = None
    name: str | None = None
    material_type: str = "fabric"
    category_id: str | None = None
    qty: Decimal
    unit: str
    unit_cost: Decimal | None = Field(default=None, ge=0)
    project_id: str | None = None
    reserve_for_project: bool = False
    width_mm: int | None = None


PayMethod = Literal["", "cash", "card", "transfer"]


class OrderIn(BaseModel):
    client_id: str | None = None
    client_name: str
    contact: str = ""
    description: str = ""
    project_id: str | None = None
    project_ids: list[str] = Field(default_factory=list)
    current_project_id: str | None = None
    status: str = "new"
    deadline: Moment | None = None
    total_price: Decimal | None = None
    prepayment: Decimal | None = None
    currency: str = ""  # пусто: валюта из настроек мастерской
    notes: str = ""
    quantity: int = Field(default=1, ge=1, le=100000)
    address: str = Field(default="", max_length=300)
    assignee: str = Field(default="", max_length=120)
    assignee_rate: Decimal | None = Field(default=None, ge=0)
    windows: list[WindowIn] = Field(default_factory=list, max_length=50)
    # Цена каждого изделия, ключ: его id. Сумма с ценой заказа может не совпадать: бывает скидка или доставка
    project_prices: dict[uuid.UUID, Annotated[Decimal, Field(ge=0)] | None] = Field(default_factory=dict)
    project_quantities: dict[uuid.UUID, Annotated[int, Field(ge=1, le=100000)] | None] = Field(default_factory=dict)
    archived: bool | None = None
    payment_method: PayMethod = ""


class OrderPatch(BaseModel):
    client_id: str | None = None
    client_name: str | None = None
    contact: str | None = None
    description: str | None = None
    project_id: str | None = None
    project_ids: list[str] | None = None
    current_project_id: str | None = None
    status: str | None = None
    deadline: Moment | None = None
    total_price: Decimal | None = None
    prepayment: Decimal | None = None
    currency: str | None = None
    notes: str | None = None
    quantity: int | None = Field(default=None, ge=1, le=100000)
    address: str | None = Field(default=None, max_length=300)
    assignee: str | None = Field(default=None, max_length=120)
    assignee_rate: Decimal | None = Field(default=None, ge=0)
    windows: list[WindowIn] | None = Field(default=None, max_length=50)
    project_prices: dict[uuid.UUID, Annotated[Decimal, Field(ge=0)] | None] = Field(default_factory=dict)
    project_quantities: dict[uuid.UUID, Annotated[int, Field(ge=1, le=100000)] | None] = Field(default_factory=dict)
    archived: bool | None = None
    # Для отменённого заказа: сразу при отмене или позже
    refund: bool = False
    cancel_projects: bool = False
    # Только вместе со status=issued: завершить изделия и списать отложенное под них
    complete_projects: bool = False
    # Только вместе с quantity: во столько же раз изменить ткань и часы изделий
    scale_projects: bool = False
    # Только вместе со status=issued: какие встречи больше не нужны
    drop_visits: list[uuid.UUID] = []
    payment_method: PayMethod = ""


class OrderPaymentIn(BaseModel):
    amount: Decimal
    method: PayMethod = ""
    note: str = Field(default="", max_length=300)
    paid_at: Moment | None = None


class PaymentMethodIn(BaseModel):
    method: PayMethod


class OrderVisitIn(BaseModel):
    title: str = Field(default="", max_length=120)
    starts_at: Moment
    note: str = ""
    done: bool = False


class CurrentProjectIn(BaseModel):
    project_id: str


class McpTokenCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class WorkStagePatch(BaseModel):
    name: str | None = None
    sort_order: int | None = None


class BatchPatch(BaseModel):
    unit_cost: Decimal | None = Field(default=None, ge=0)
    currency: str | None = None
    supplier: str | None = None
    purchased_at: Moment | None = None
    comment: str | None = None


class CutPatch(BaseModel):
    width_mm: int | None = None
    remaining_length_mm: int | None = None
    is_irregular: bool | None = None
    description: str | None = None
    media_id: str | None = None
    status: str | None = None


class ExpensePatch(BaseModel):
    name: str | None = None
    amount: Decimal | None = None
    currency: str | None = None
    comment: str | None = None


class JournalPatch(BaseModel):
    text: str | None = None
    kind: str | None = None
    media_ids: list[str] | None = None
    stage_id: str | None = None


class CollectionItemPatch(BaseModel):
    title: str | None = None
    text: str | None = None
    url: str | None = None
    media_id: str | None = None
    sort_order: int | None = None


class DemoSeedIn(BaseModel):
    lang: str = "ru"
