import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def new_uuid() -> uuid.UUID:
    return uuid.uuid4()


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    pass


id_col = lambda: mapped_column(
    Uuid, primary_key=True, default=new_uuid,
)
ts_col = lambda **kw: mapped_column(DateTime(timezone=True), default=utcnow, **kw)


class User(Base):
    __tablename__ = "users"
    id = id_col()
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    email: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), default="")
    owner_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True, nullable=True)  # помощник этой мастерской
    created_at = ts_col()
    version: Mapped[int] = mapped_column(Integer, default=1)
    settings: Mapped["UserSettings"] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()


class UserSession(Base):
    __tablename__ = "user_sessions"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    csrf_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at = ts_col()
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class IdempotentRequest(Base):
    __tablename__ = "idempotent_requests"
    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_idempotent_request"),)
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    key: Mapped[str] = mapped_column(String(80), nullable=False)
    status: Mapped[int | None] = mapped_column(Integer, nullable=True)  # NULL: запрос ещё выполняется
    body: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at = ts_col(index=True)


class UserSettings(Base):
    __tablename__ = "user_settings"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), unique=True, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Almaty")
    hourly_rate: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    theme: Mapped[str] = mapped_column(String(16), default="system")  # light|dark|system
    length_unit: Mapped[str] = mapped_column(String(16), default="m")
    width_unit: Mapped[str] = mapped_column(String(16), default="cm")
    project_types: Mapped[list] = mapped_column(JSON, default=list)
    long_session_warn_hours: Mapped[int] = mapped_column(Integer, default=8)
    onboarding_done: Mapped[bool] = mapped_column(Boolean, default=False)
    work_mode: Mapped[str] = mapped_column(String(16), default="both")  # self|orders|both
    requisites: Mapped[str] = mapped_column(Text, default="", server_default="")  # шапка квитанций и счетов
    markup: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)  # последняя наценка, %
    demo_ids: Mapped[dict | None] = mapped_column(JSON, nullable=True, default=None)
    version: Mapped[int] = mapped_column(Integer, default=1)
    user: Mapped[User] = relationship(back_populates="settings")


class Category(Base):
    __tablename__ = "categories"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at = ts_col()


class StorageLocation(Base):
    __tablename__ = "storage_locations"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Tag(Base):
    __tablename__ = "tags"
    __table_args__ = (UniqueConstraint("user_id", "name"),)
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)


class MediaAsset(Base):
    __tablename__ = "media_assets"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)  # relative stored name
    thumb_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    original_name: Mapped[str] = mapped_column(String(255), default="")
    mime: Mapped[str] = mapped_column(String(120), default="image/webp")
    kind: Mapped[str] = mapped_column(String(16), default="image")  # image|pdf|other
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    owner_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    owner_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()


class Material(Base):
    __tablename__ = "materials"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    category_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("categories.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    material_type: Mapped[str] = mapped_column(String(32), default="fabric")
    # fabric|accessory|thread|lining|interfacing|decorative|consumable|other
    base_unit: Mapped[str] = mapped_column(String(16), default="m")  # m|cm|pcs|g|kg|spool|pack
    units_per_package: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    description: Mapped[str] = mapped_column(Text, default="")
    colors: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    manufacturer: Mapped[str] = mapped_column(String(160), default="")
    sku: Mapped[str] = mapped_column(String(120), default="")
    storage_location_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("storage_locations.id"), nullable=True)
    supplier: Mapped[str] = mapped_column(String(200), default="")
    product_url: Mapped[str] = mapped_column(String(500), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    # fabric specifics (all optional)
    fabric_type: Mapped[str] = mapped_column(String(120), default="")
    composition: Mapped[str] = mapped_column(String(300), default="")
    width_mm: Mapped[int | None] = mapped_column(Integer, nullable=True)
    density_gm2: Mapped[int | None] = mapped_column(Integer, nullable=True)
    stretch: Mapped[str] = mapped_column(String(32), default="")  # none|low|medium|high
    stretch_direction: Mapped[str] = mapped_column(String(32), default="")
    shrinkage_percent: Mapped[Decimal | None] = mapped_column(Numeric(8, 2), nullable=True)
    repeat_mm: Mapped[int | None] = mapped_column(Integer, nullable=True)
    transparency: Mapped[str] = mapped_column(String(32), default="")
    season: Mapped[str] = mapped_column(String(120), default="")
    care: Mapped[str] = mapped_column(Text, default="")
    decatized: Mapped[bool] = mapped_column(Boolean, default=False)
    cutting_notes: Mapped[str] = mapped_column(Text, default="")
    primary_media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)


class MaterialBatch(Base):
    __tablename__ = "material_batches"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    material_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("materials.id"), index=True, nullable=False)
    qty_received: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    unit: Mapped[str] = mapped_column(String(16), nullable=False)
    unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    supplier: Mapped[str] = mapped_column(String(200), default="")
    purchased_at = ts_col()
    comment: Mapped[str] = mapped_column(Text, default="")
    idempotency_key: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    created_at = ts_col()


class FabricCut(Base):
    __tablename__ = "fabric_cuts"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    material_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("materials.id"), index=True, nullable=False)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("material_batches.id"), nullable=True)
    length_mm: Mapped[int] = mapped_column(Integer, nullable=False)
    width_mm: Mapped[int] = mapped_column(Integer, nullable=False)
    remaining_length_mm: Mapped[int] = mapped_column(Integer, nullable=False)
    is_irregular: Mapped[bool] = mapped_column(Boolean, default=False)
    description: Mapped[str] = mapped_column(Text, default="")
    media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="active")  # active|consumed|archived
    created_at = ts_col()
    version: Mapped[int] = mapped_column(Integer, default=1)


# receipt|return|adjustment (signed) | consumption|damage|waste (negative qty stored positive, sign by type)
# reserve|release_reserve recorded for audit, excluded from actual stock
class StockMovement(Base):
    __tablename__ = "stock_movements"
    __table_args__ = (UniqueConstraint("user_id", "idempotency_key", name="uq_movement_idem"),)
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    material_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("materials.id"), index=True, nullable=False)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("material_batches.id"), nullable=True)
    cut_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fabric_cuts.id"), nullable=True)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"), nullable=True)
    type: Mapped[str] = mapped_column(String(24), nullable=False)
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    unit: Mapped[str] = mapped_column(String(16), nullable=False)
    unit_cost_snapshot: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    comment: Mapped[str] = mapped_column(Text, default="")
    idempotency_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at = ts_col()


class StockReservation(Base):
    __tablename__ = "stock_reservations"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    material_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("materials.id"), index=True, nullable=False)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("material_batches.id"), nullable=True)
    cut_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fabric_cuts.id"), nullable=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    project_material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("project_materials.id"), nullable=True)
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    unit: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="active")  # active|released|fulfilled
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)


class Project(Base):
    __tablename__ = "projects"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    project_type: Mapped[str] = mapped_column(String(80), default="Прочее")
    size: Mapped[str] = mapped_column(String(40), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(24), default="idea")
    # idea|planned|waiting_materials|in_progress|paused|completed|archived|cancelled
    planned_deadline = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at = mapped_column(DateTime(timezone=True), nullable=True)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    notes: Mapped[str] = mapped_column(Text, default="")
    hourly_rate: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    planned_duration_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    markup: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    primary_media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)


class ProjectMaterial(Base):
    __tablename__ = "project_materials"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("materials.id"), nullable=True)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("material_batches.id"), nullable=True)
    cut_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fabric_cuts.id"), nullable=True)
    temp_name: Mapped[str] = mapped_column(String(200), default="")
    planned_qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=0)
    unit: Mapped[str] = mapped_column(String(16), default="m")
    planned_unit_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    comment: Mapped[str] = mapped_column(Text, default="")
    created_at = ts_col()


class MaterialConsumption(Base):
    __tablename__ = "material_consumptions"
    __table_args__ = (UniqueConstraint("user_id", "idempotency_key", name="uq_consumption_idem"),)
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    project_material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("project_materials.id"), nullable=True)
    material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("materials.id"), nullable=True)
    batch_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("material_batches.id"), nullable=True)
    cut_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fabric_cuts.id"), nullable=True)
    actual_qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    waste_qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=0)
    unit: Mapped[str] = mapped_column(String(16), nullable=False)
    unit_cost_snapshot: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    idempotency_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at = ts_col()


class WorkStage(Base):
    __tablename__ = "work_stages"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class WorkSession(Base):
    __tablename__ = "work_sessions"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_stages.id"), nullable=True)
    stage_name: Mapped[str] = mapped_column(String(120), default="")
    status: Mapped[str] = mapped_column(String(16), default="running")  # running|paused|completed
    started_at = mapped_column(DateTime(timezone=True), nullable=True)
    accumulated_seconds: Mapped[int] = mapped_column(Integer, default=0)
    ended_at = mapped_column(DateTime(timezone=True), nullable=True)
    duration_seconds: Mapped[int] = mapped_column(Integer, default=0)
    hourly_rate: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    source: Mapped[str] = mapped_column(String(16), default="timer")  # timer|manual
    comment: Mapped[str] = mapped_column(Text, default="")
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)


class ProjectExpense(Base):
    __tablename__ = "project_expenses"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    comment: Mapped[str] = mapped_column(Text, default="")
    order_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True, nullable=True)  # сдельная из этого заказа
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    occurred_at = ts_col()


class ProjectCostSnapshot(Base):
    __tablename__ = "project_cost_snapshots"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), unique=True, nullable=False)
    version_no: Mapped[int] = mapped_column(Integer, default=1)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    breakdown: Mapped[dict] = mapped_column(JSON, default=dict)
    total_cost: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=0)
    has_unknown_costs: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at = ts_col()


class Collection(Base):
    __tablename__ = "collections"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[list] = mapped_column(JSON, default=list)
    cover_media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)


class CollectionItem(Base):
    __tablename__ = "collection_items"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    collection_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("collections.id"), index=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)  # material|project|pattern|media|link|note
    ref_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    url: Mapped[str] = mapped_column(String(500), default="")
    title: Mapped[str] = mapped_column(String(200), default="")
    text: Mapped[str] = mapped_column(Text, default="")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Pattern(Base):
    __tablename__ = "patterns"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    project_type: Mapped[str] = mapped_column(String(80), default="")
    author: Mapped[str] = mapped_column(String(200), default="")
    sizes: Mapped[str] = mapped_column(String(200), default="")
    purchase_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    recommended_usage: Mapped[str] = mapped_column(String(200), default="")
    recommended_width_mm: Mapped[int | None] = mapped_column(Integer, nullable=True)
    recommended_materials: Mapped[str] = mapped_column(Text, default="")
    url: Mapped[str] = mapped_column(String(500), default="")
    instructions: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    primary_media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    pdf_media_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("media_assets.id"), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    version: Mapped[int] = mapped_column(Integer, default=1)


class ProjectPattern(Base):
    __tablename__ = "project_patterns"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    pattern_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("patterns.id"), nullable=False)
    cost_share: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)


class JournalEntry(Base):
    __tablename__ = "journal_entries"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), index=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(32), default="note")
    text: Mapped[str] = mapped_column(Text, default="")
    media_ids: Mapped[list] = mapped_column(JSON, default=list)
    stage_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_stages.id"), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()


class ShoppingItem(Base):
    __tablename__ = "shopping_items"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("materials.id"), nullable=True)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id"), nullable=True)
    qty: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    unit: Mapped[str] = mapped_column(String(16), default="m")
    estimated_cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    store: Mapped[str] = mapped_column(String(200), default="")
    url: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(16), default="needed")  # needed|purchased
    auto_key: Mapped[str | None] = mapped_column(String(120), unique=True, nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    version: Mapped[int] = mapped_column(Integer, default=1)


class Client(Base):
    """Карточка клиента с мерками и историей заказов."""

    __tablename__ = "clients"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    contact: Mapped[str] = mapped_column(String(300), default="")
    measurements: Mapped[dict] = mapped_column(JSON, default=dict)
    requisites: Mapped[str] = mapped_column(Text, default="", server_default="")  # для счёта и акта
    notes: Mapped[str] = mapped_column(Text, default="")
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)


class Order(Base):
    """Заказ клиента на пошив одного или нескольких изделий (см. OrderProject)."""

    __tablename__ = "orders"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    client_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("clients.id"), index=True, nullable=True)
    number: Mapped[int | None] = mapped_column(Integer, nullable=True)  # свой счёт у каждой мастерской
    client_name: Mapped[str] = mapped_column(String(200), nullable=False)
    contact: Mapped[str] = mapped_column(String(300), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    quantity: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    address: Mapped[str] = mapped_column(String(300), default="", server_default="")
    assignee: Mapped[str] = mapped_column(String(120), default="", server_default="")
    assignee_rate: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)  # сдельно за штуку
    assignee_paid: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=0, server_default="0")
    assignee_payouts: Mapped[list] = mapped_column(JSON, default=list, server_default=text("'[]'"))  # at, amount
    windows: Mapped[list] = mapped_column(JSON, default=list, server_default=text("'[]'"))  # name, width, height в см
    price_log: Mapped[list] = mapped_column(JSON, default=list, server_default=text("'[]'"))  # at, author, old, new
    status: Mapped[str] = mapped_column(String(24), default="new")
    # new|confirmed|in_work|waiting_materials|ready|issued|cancelled
    deadline = mapped_column(DateTime(timezone=True), nullable=True)
    total_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    prepayment: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="KZT")
    notes: Mapped[str] = mapped_column(Text, default="")
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)
    version: Mapped[int] = mapped_column(Integer, default=1)


class OrderProject(Base):
    """Изделие внутри заказа; is_current — изделие, которое сейчас шьют."""

    __tablename__ = "order_projects"
    __table_args__ = (
        UniqueConstraint("order_id", "project_id", name="uq_order_project_pair"),
        UniqueConstraint("project_id", name="uq_order_project_single"),
    )
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id"), index=True, nullable=False)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id"), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    is_current: Mapped[bool] = mapped_column(Boolean, default=False)
    quantity: Mapped[int | None] = mapped_column(Integer, nullable=True)  # price за все штуки
    price: Mapped[Decimal | None] = mapped_column(Numeric(18, 4), nullable=True)
    created_at = ts_col()


class OrderPayment(Base):
    """Движение денег по заказу: оплата (+) или возврат и исправление (−). Order.prepayment хранит сумму."""

    __tablename__ = "order_payments"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id"), index=True, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    method: Mapped[str] = mapped_column(String(16), default="")  # ""|cash|card|transfer
    note: Mapped[str] = mapped_column(String(300), default="")
    author: Mapped[str] = mapped_column(String(120), default="", server_default="")  # помощник, который принял
    paid_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_at = ts_col()


class OrderVisit(Base):
    """Примерка, замер или выезд по заказу."""

    __tablename__ = "order_visits"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("orders.id"), index=True, nullable=False)
    title: Mapped[str] = mapped_column(String(120), default="")
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    note: Mapped[str] = mapped_column(Text, default="")
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at = ts_col()


class PinterestConnection(Base):
    __tablename__ = "pinterest_connections"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), unique=True, nullable=False)
    pinterest_username: Mapped[str] = mapped_column(String(120), default="")
    pinterest_account_type: Mapped[str] = mapped_column(String(40), default="")
    access_token: Mapped[str] = mapped_column(Text, nullable=False)
    refresh_token: Mapped[str] = mapped_column(Text, default="")
    token_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    refresh_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    scopes: Mapped[str] = mapped_column(String(300), default="")
    last_error: Mapped[str] = mapped_column(Text, default="")
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)


class PinterestOAuthState(Base):
    __tablename__ = "pinterest_oauth_states"
    state: Mapped[str] = mapped_column(String(128), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    return_to: Mapped[str] = mapped_column(String(255), default="/profile?tab=settings")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at = ts_col()


class PinterestBoardLink(Base):
    __tablename__ = "pinterest_board_links"
    __table_args__ = (UniqueConstraint("user_id", "board_id", name="uq_pinterest_user_board"),)
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    board_id: Mapped[str] = mapped_column(String(128), nullable=False)
    board_name: Mapped[str] = mapped_column(String(200), nullable=False)
    board_privacy: Mapped[str] = mapped_column(String(32), default="PUBLIC")
    board_url: Mapped[str] = mapped_column(String(500), default="")
    collection_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("collections.id"), index=True, nullable=False)
    auto_sync: Mapped[bool] = mapped_column(Boolean, default=True)
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_sync_count: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str] = mapped_column(Text, default="")
    created_at = ts_col()
    updated_at = ts_col(onupdate=utcnow)


class PinterestSyncedPin(Base):
    __tablename__ = "pinterest_synced_pins"
    __table_args__ = (UniqueConstraint("link_id", "pin_id", name="uq_pinterest_link_pin"),)
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    link_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pinterest_board_links.id"), index=True, nullable=False)
    pin_id: Mapped[str] = mapped_column(String(128), nullable=False)
    created_at = ts_col()


class McpOAuthClient(Base):
    __tablename__ = "mcp_oauth_clients"
    id = id_col()
    client_id: Mapped[str] = mapped_column(String(80), unique=True, nullable=False, index=True)
    client_name: Mapped[str] = mapped_column(String(200), default="")
    redirect_uris: Mapped[list] = mapped_column(JSON, default=list)
    created_at = ts_col()


class McpOAuthCode(Base):
    __tablename__ = "mcp_oauth_codes"
    id = id_col()
    code_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    client_id: Mapped[str] = mapped_column(String(80), nullable=False)
    redirect_uri: Mapped[str] = mapped_column(Text, nullable=False)
    code_challenge: Mapped[str] = mapped_column(String(128), nullable=False)
    resource: Mapped[str] = mapped_column(Text, default="")
    scope: Mapped[str] = mapped_column(String(120), default="swatch:all")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()


class McpToken(Base):
    __tablename__ = "mcp_tokens"
    id = id_col()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    kind: Mapped[str] = mapped_column(String(16), default="personal")  # personal|oauth
    client_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    token_prefix: Mapped[str] = mapped_column(String(16), default="")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    refresh_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    scope: Mapped[str] = mapped_column(String(120), default="swatch:all")
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = ts_col()
