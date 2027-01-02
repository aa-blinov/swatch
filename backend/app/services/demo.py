"""Учебный пример для новых пользователей (создание и точное удаление в 1 клик)."""
import io
import uuid
from datetime import UTC, datetime
from decimal import Decimal

from PIL import Image, ImageDraw
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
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
    User,
    WorkSession,
    WorkStage,
)
from app.services.media import process_upload, thumb_name_for
from app.services.pinterest import delete_board_links

DEMO_PRICES: dict[str, dict[str, Decimal]] = {
    "KZT": {"fabric": Decimal(4500), "pattern": Decimal(2400), "zipper": Decimal(650), "rate": Decimal(3000)},
    "RUB": {"fabric": Decimal(950), "pattern": Decimal(490), "zipper": Decimal(150), "rate": Decimal(700)},
    "USD": {"fabric": Decimal(14), "pattern": Decimal(8), "zipper": Decimal(3), "rate": Decimal(15)},
    "EUR": {"fabric": Decimal(13), "pattern": Decimal(7), "zipper": Decimal(3), "rate": Decimal(14)},
    "UZS": {"fabric": Decimal(120000), "pattern": Decimal(65000), "zipper": Decimal(18000), "rate": Decimal(80000)},
    "KGS": {"fabric": Decimal(800), "pattern": Decimal(450), "zipper": Decimal(120), "rate": Decimal(550)},
}


def _make_swatch_png(base: tuple[int, int, int], line: tuple[int, int, int]) -> bytes:
    """Генерирует аккуратный фактурный квадрат ткани в памяти (без внешних файлов)."""
    size = 360
    img = Image.new("RGB", (size, size), base)
    draw = ImageDraw.Draw(img)
    for i in range(0, size, 12):
        draw.line([(i, 0), (i, size)], fill=line, width=1)
        draw.line([(0, i), (size, i)], fill=line, width=1)
    for i in range(6, size, 24):
        draw.line([(i, 0), (i, size)], fill=tuple(min(255, c + 12) for c in base), width=1)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _unlink_asset_files(user_id: uuid.UUID, asset: MediaAsset) -> None:
    root = get_settings().media_dir / str(user_id)
    for name in {asset.filename, asset.thumb_filename, thumb_name_for(asset.filename)}:
        if not name:
            continue
        p = root / name
        try:
            if p.exists():
                p.unlink()
        except OSError:
            pass


def create_demo_data(db: Session, user: User, lang: str = "ru") -> dict:
    s = user.settings
    if s.demo_ids:
        mid = s.demo_ids.get("material_id")
        pid = s.demo_ids.get("project_id")
        try:
            has_mat = mid and db.get(Material, uuid.UUID(str(mid))) is not None
            has_proj = pid and db.get(Project, uuid.UUID(str(pid))) is not None
        except (ValueError, TypeError):
            has_mat = has_proj = False
        if has_mat or has_proj:
            return dict(s.demo_ids)

    is_en = (lang or "ru").lower().startswith("en")
    currency = (s.currency or "KZT").upper()
    prices = DEMO_PRICES.get(currency, DEMO_PRICES["KZT"])
    now = datetime.now(UTC)

    cat_fabric = db.execute(
        select(Category).where(
            Category.user_id == user.id,
            ~Category.archived,
            Category.parent_id.is_(None),
            Category.name == "Ткани",
        )
    ).scalars().first()

    stage_cut = db.execute(
        select(WorkStage).where(
            WorkStage.user_id == user.id,
            ~WorkStage.archived,
            WorkStage.name == "Раскрой",
        )
    ).scalars().first()

    mat = Material(
        user_id=user.id,
        category_id=cat_fabric.id if cat_fabric else None,
        name="Sample: Sage Linen" if is_en else "Пример: Лён шалфейный",
        material_type="fabric",
        base_unit="m",
        width_mm=1500,
        composition="100% linen" if is_en else "100% лён",
        density_gm2=185,
        notes=(
            "Demo fabric so you can see how cuts, reservations, and costing work."
            if is_en
            else "Учебная ткань: посмотрите, как работают отрезы, отложенная ткань и расчёт себестоимости."
        ),
    )
    db.add(mat)
    db.flush()

    png_sage = _make_swatch_png((145, 165, 138), (126, 146, 120))
    mat_asset = process_upload(user.id, png_sage, "demo-linen.png", owner_type="material", owner_id=mat.id)
    db.add(mat_asset)
    db.flush()
    mat.primary_media_id = mat_asset.id

    batch = MaterialBatch(
        user_id=user.id,
        material_id=mat.id,
        qty_received=Decimal("3.5"),
        unit="m",
        unit_cost=prices["fabric"],
        currency=currency,
        purchased_at=now,
        comment="Sample purchase" if is_en else "Учебная покупка",
    )
    db.add(batch)
    db.flush()

    db.add(StockMovement(
        user_id=user.id,
        material_id=mat.id,
        batch_id=batch.id,
        type="receipt",
        qty=Decimal("3.5"),
        unit="m",
        unit_cost_snapshot=prices["fabric"],
        currency=currency,
        comment="Sample purchase" if is_en else "Учебная покупка",
    ))
    db.add(FabricCut(
        user_id=user.id,
        material_id=mat.id,
        batch_id=batch.id,
        length_mm=3500,
        width_mm=1500,
        remaining_length_mm=3500,
        description="Main cut" if is_en else "Основной отрез",
    ))

    # Идея (доска)
    col = Collection(
        user_id=user.id,
        name="Sample: Summer Ideas" if is_en else "Пример: Идеи на лето",
        description=(
            "Save photos, notes, and Pinterest boards here."
            if is_en
            else "Сюда можно сохранять фото, заметки и доски из Pinterest."
        ),
    )
    db.add(col)
    db.flush()

    col_asset = process_upload(user.id, png_sage, "demo-idea.png", owner_type="collection", owner_id=col.id)
    db.add(col_asset)
    db.flush()
    col.cover_media_id = col_asset.id

    db.add(CollectionItem(
        user_id=user.id,
        collection_id=col.id,
        kind="media",
        media_id=col_asset.id,
        title="Midi sundress silhouette" if is_en else "Сарафан миди в оттенке шалфея",
        sort_order=0,
    ))
    db.add(CollectionItem(
        user_id=user.id,
        collection_id=col.id,
        kind="note",
        title="Neckline finish" if is_en else "Обработка горловины",
        text=(
            "Bias binding 3 cm wide, edge-stitch 1 mm."
            if is_en
            else "Косая бейка из основной ткани, отстрочка 1 мм."
        ),
        sort_order=1,
    ))

    # Выкройка
    pat = Pattern(
        user_id=user.id,
        name="Sample: A-Line Dress" if is_en else "Пример: Платье А-силуэта",
        project_type="Платье",
        sizes="42–48",
        purchase_cost=prices["pattern"],
        recommended_usage="2.4 m" if is_en else "2,4 м",
        recommended_width_mm=1450,
        notes="Demo pattern" if is_en else "Учебная выкройка для примера расчёта.",
    )
    db.add(pat)
    db.flush()

    # Изделие в работе
    proj = Project(
        user_id=user.id,
        name="Sample: Linen Dress" if is_en else "Пример: Льняное платье",
        project_type="Платье",
        size="44",
        status="in_progress",
        planned_duration_seconds=14400,
        hourly_rate=s.hourly_rate if s.hourly_rate is not None else prices["rate"],
        notes=(
            "Hidden zipper in the side seam."
            if is_en
            else "Потайная молния в боковом шве, карманы в швах."
        ),
    )
    db.add(proj)
    db.flush()

    pm = ProjectMaterial(
        user_id=user.id,
        project_id=proj.id,
        material_id=mat.id,
        batch_id=batch.id,
        planned_qty=Decimal("2.4"),
        unit="m",
        comment="Main fabric" if is_en else "Основа",
    )
    db.add(pm)
    db.flush()

    db.add(StockReservation(
        user_id=user.id,
        material_id=mat.id,
        batch_id=batch.id,
        project_id=proj.id,
        project_material_id=pm.id,
        qty=Decimal("2.4"),
        unit="m",
        status="active",
    ))

    db.add(ProjectPattern(
        user_id=user.id,
        project_id=proj.id,
        pattern_id=pat.id,
        cost_share=(prices["pattern"] / Decimal(2)).quantize(Decimal("0.01")),
    ))
    db.add(ProjectExpense(
        user_id=user.id,
        project_id=proj.id,
        name="Hidden zipper 50 cm" if is_en else "Потайная молния 50 см",
        amount=prices["zipper"],
        currency=currency,
    ))
    db.add(WorkSession(
        user_id=user.id,
        project_id=proj.id,
        stage_id=stage_cut.id if stage_cut else None,
        stage_name=stage_cut.name if stage_cut else ("Cutting" if is_en else "Раскрой"),
        status="completed",
        started_at=now,
        ended_at=now,
        accumulated_seconds=5400,
        duration_seconds=5400,
        hourly_rate=s.hourly_rate if s.hourly_rate is not None else prices["rate"],
        source="manual",
        comment="Pre-washing and cutting" if is_en else "Декатировка и раскрой",
    ))

    demo_ids = {
        "material_id": str(mat.id),
        "project_id": str(proj.id),
        "collection_id": str(col.id),
        "pattern_id": str(pat.id),
        "media_ids": [str(mat_asset.id), str(col_asset.id)],
    }
    s.demo_ids = demo_ids
    s.version += 1
    db.commit()
    return dict(demo_ids)


def _as_uuid(val: object) -> uuid.UUID | None:
    if not val:
        return None
    try:
        return uuid.UUID(str(val))
    except (ValueError, TypeError):
        return None


def clear_demo_data(db: Session, user: User) -> dict:
    s = user.settings
    demo_ids = s.demo_ids
    if not demo_ids:
        return {"cleared": False}

    mat_id = _as_uuid(demo_ids.get("material_id"))
    proj_id = _as_uuid(demo_ids.get("project_id"))
    col_id = _as_uuid(demo_ids.get("collection_id"))
    pat_id = _as_uuid(demo_ids.get("pattern_id"))
    media_ids = [u for u in (_as_uuid(x) for x in (demo_ids.get("media_ids") or [])) if u is not None]

    # Удаляем строго записи, созданные примером, и только данного пользователя
    if proj_id:
        for model in (
            OrderProject,
            JournalEntry,
            ProjectPattern,
            ProjectCostSnapshot,
            ProjectExpense,
            WorkSession,
            MaterialConsumption,
            StockReservation,
            StockMovement,
            ShoppingItem,
            ProjectMaterial,
        ):
            db.execute(delete(model).where(model.user_id == user.id, model.project_id == proj_id))
        db.execute(delete(Project).where(Project.user_id == user.id, Project.id == proj_id))

    if mat_id:
        for model in (
            MaterialConsumption,
            StockReservation,
            StockMovement,
            ShoppingItem,
            ProjectMaterial,
            FabricCut,
            MaterialBatch,
        ):
            db.execute(delete(model).where(model.user_id == user.id, model.material_id == mat_id))
        db.execute(delete(Material).where(Material.user_id == user.id, Material.id == mat_id))

    if col_id:
        delete_board_links(db, user.id, col_id)
        db.execute(delete(CollectionItem).where(CollectionItem.user_id == user.id, CollectionItem.collection_id == col_id))
        db.execute(delete(Collection).where(Collection.user_id == user.id, Collection.id == col_id))

    if pat_id:
        db.execute(delete(ProjectPattern).where(ProjectPattern.user_id == user.id, ProjectPattern.pattern_id == pat_id))
        db.execute(delete(Pattern).where(Pattern.user_id == user.id, Pattern.id == pat_id))

    assets_to_remove: list[MediaAsset] = []
    for mid in media_ids:
        asset = db.execute(
            select(MediaAsset).where(MediaAsset.user_id == user.id, MediaAsset.id == mid)
        ).scalar_one_or_none()
        if asset:
            try:
                with db.begin_nested():
                    db.delete(asset)
                    db.flush()
            except IntegrityError:
                continue  # идею с этим фото перенесли в свою доску: фото остаётся
            assets_to_remove.append(asset)

    s.demo_ids = None
    s.version += 1
    db.commit()

    for asset in assets_to_remove:
        _unlink_asset_files(user.id, asset)

    return {"cleared": True}
