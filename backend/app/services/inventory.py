"""Складской учёт: остатки выводятся из журнала движений и активных резервов."""
import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import err
from app.database.models import (
    FabricCut,
    Material,
    MaterialBatch,
    MaterialConsumption,
    ProjectMaterial,
    StockMovement,
    StockReservation,
)

INCREASE_TYPES = {"receipt", "return"}
DECREASE_TYPES = {"consumption", "damage", "waste"}


def aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def actual_stock(db: Session, user_id: uuid.UUID, material_id: uuid.UUID,
                 batch_id: uuid.UUID | None = None) -> Decimal:
    rows = db.execute(
        select(StockMovement.type, StockMovement.qty).where(
            StockMovement.user_id == user_id,
            StockMovement.material_id == material_id,
            StockMovement.type.notin_(["reserve", "release_reserve"]),
            StockMovement.batch_id == batch_id if batch_id else True,
        )
    ).all()
    total = Decimal(0)
    for t, q in rows:
        q = Decimal(q)
        if t in INCREASE_TYPES or t == "adjustment":
            total += q  # adjustment хранится со знаком
        elif t in DECREASE_TYPES:
            total -= q
    return total


def reserved_stock(db: Session, user_id: uuid.UUID, material_id: uuid.UUID,
                   batch_id: uuid.UUID | None = None,
                   exclude_project: uuid.UUID | None = None) -> Decimal:
    stmt = select(func.coalesce(func.sum(StockReservation.qty), 0)).where(
        StockReservation.user_id == user_id,
        StockReservation.material_id == material_id,
        StockReservation.status == "active",
        StockReservation.batch_id == batch_id if batch_id else True,
    )
    if exclude_project:
        stmt = stmt.where(StockReservation.project_id != exclude_project)
    return Decimal(db.execute(stmt).scalar_one() or 0)


def free_stock(db: Session, user_id, material_id, batch_id=None) -> Decimal:
    return actual_stock(db, user_id, material_id, batch_id) - reserved_stock(
        db, user_id, material_id, batch_id)


UNIT_NAMES = {"m": "м", "cm": "см", "pcs": "шт.", "g": "г", "kg": "кг", "spool": "кат.", "pack": "упак."}


def qty_text(qty, unit: str) -> str:
    """Количество для сообщений человеку: «2,5 м», а не «2.500000 m»."""
    number = f"{qty:f}"
    if "." in number:
        number = number.rstrip("0").rstrip(".")
    return f"{number.replace('.', ',')} {UNIT_NAMES.get(unit, unit)}"


def check_unit(material: Material, unit: str) -> None:
    if unit != material.base_unit:
        # Допустимая явная конверсия только ткань м<->мм внутри отрезов обрабатывается отдельно.
        raise err("material_unit_mismatch",
                  f"Единица «{UNIT_NAMES.get(unit, unit)}» не подходит: материал учитывается в «{UNIT_NAMES.get(material.base_unit, material.base_unit)}»")


def get_material(db: Session, user_id: uuid.UUID, material_id: uuid.UUID) -> Material:
    m = db.get(Material, material_id)
    if not m or m.user_id != user_id:
        raise err("not_found", "Материал не найден", 404)
    return m


def get_batch(db: Session, user_id: uuid.UUID, batch_id: uuid.UUID | None) -> MaterialBatch | None:
    if not batch_id:
        return None
    b = db.get(MaterialBatch, batch_id)
    if not b or b.user_id != user_id:
        raise err("not_found", "Партия не найдена", 404)
    return b


def pick_batch(db: Session, user_id: uuid.UUID, material_id: uuid.UUID,
               qty: Decimal, batch_id: uuid.UUID | None = None,
               project_id: uuid.UUID | None = None) -> MaterialBatch | None:
    """FIFO-выбор партии с доступным остатком (с учётом собственного резерва проекта)."""
    if batch_id:
        return get_batch(db, user_id, batch_id)
    batches = db.execute(
        select(MaterialBatch).where(
            MaterialBatch.user_id == user_id, MaterialBatch.material_id == material_id)
        .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)
    ).scalars().all()
    if project_id:
        # Сначала партия, которую под изделие уже отложили: иначе отложенное останется висеть и спишется второй раз
        own_ids = {r.batch_id for r in active_reservations(db, user_id, project_id) if r.material_id == material_id}
        batches = sorted(batches, key=lambda b: b.id not in own_ids)
    best_batch = None
    best_avail = Decimal(-1)
    for b in batches:
        avail = actual_stock(db, user_id, material_id, b.id) - reserved_stock(
            db, user_id, material_id, b.id, exclude_project=project_id)
        if avail >= qty:
            return b
        if avail > best_avail:
            best_avail = avail
            best_batch = b
    return best_batch or (batches[0] if batches else None)


def batch_unit_cost(batch: MaterialBatch | None) -> Decimal | None:
    return Decimal(batch.unit_cost) if batch and batch.unit_cost is not None else None


def add_movement(db: Session, *, user_id, material_id, type_, qty: Decimal, unit: str,
                 batch_id=None, cut_id=None, project_id=None, unit_cost=None,
                 currency="KZT", comment="", idempotency_key=None) -> StockMovement:
    if idempotency_key:
        existing = db.execute(select(StockMovement).where(
            StockMovement.user_id == user_id,
            StockMovement.idempotency_key == idempotency_key)).scalar_one_or_none()
        if existing:
            raise err("duplicate_operation", "Операция уже выполнена", 409)
    mv = StockMovement(
        user_id=user_id, material_id=material_id, batch_id=batch_id, cut_id=cut_id,
        project_id=project_id, type=type_, qty=qty, unit=unit,
        unit_cost_snapshot=unit_cost, currency=currency, comment=comment,
        idempotency_key=idempotency_key)
    db.add(mv)
    db.flush()
    return mv


def receive_batch(db: Session, *, user_id, material: Material, qty: Decimal, unit: str,
                  unit_cost=None, currency="KZT", supplier="", purchased_at=None,
                  cuts: list[dict] | None = None, comment="",
                  idempotency_key=None) -> MaterialBatch:
    check_unit(material, unit)
    if qty <= 0:
        raise err("invalid_quantity", "Количество должно быть больше нуля")
    if idempotency_key:
        existing = db.execute(select(MaterialBatch).where(
            MaterialBatch.user_id == user_id,
            MaterialBatch.idempotency_key == idempotency_key)).scalar_one_or_none()
        if existing:
            return existing
    batch = MaterialBatch(
        user_id=user_id, material_id=material.id, qty_received=qty, unit=unit,
        unit_cost=unit_cost, currency=currency, supplier=supplier or material.supplier,
        purchased_at=purchased_at or datetime.now(UTC), comment=comment,
        idempotency_key=idempotency_key)
    db.add(batch)
    db.flush()
    receipt = add_movement(db, user_id=user_id, material_id=material.id, type_="receipt", qty=qty,
                 unit=unit, batch_id=batch.id, unit_cost=unit_cost, currency=currency,
                 comment=comment or "Поступление", idempotency_key=f"receipt:{idempotency_key}" if idempotency_key else None)
    if purchased_at:
        receipt.created_at = batch.purchased_at  # история и выгрузка показывают день покупки
    for c in cuts or []:
        length_mm = int(c.get("length_mm") or 0)
        width_mm = int(c.get("width_mm") or (material.width_mm or 0))
        if length_mm <= 0:
            raise err("invalid_fabric_cut", "Укажите длину отреза в миллиметрах")
        db.add(FabricCut(
            user_id=user_id, material_id=material.id, batch_id=batch.id,
            length_mm=length_mm, width_mm=width_mm, remaining_length_mm=length_mm,
            is_irregular=bool(c.get("is_irregular")), description=c.get("description", "")))
    db.flush()
    return batch


def create_reservation(db: Session, *, user_id, project_id, material: Material, qty: Decimal,
                       unit: str, batch_id=None, cut_id=None,
                       project_material_id=None) -> StockReservation:
    check_unit(material, unit)
    if qty <= 0:
        raise err("invalid_quantity", "Количество должно быть больше нуля")
    batch = get_batch(db, user_id, batch_id) if batch_id else None
    free = free_stock(db, user_id, material.id, batch.id if batch else None)
    if qty > free:
        raise err("insufficient_free_stock",
                  f"Не хватает свободного остатка: доступно {qty_text(free, unit)}")
    if not batch and not cut_id:
        # Каждая партия своей строкой: видно, где отложено, и расчёт берёт её цену
        parts = split_by_batches(db, user_id, material.id, qty)
        if len(parts) > 1:
            made = [create_reservation(
                db, user_id=user_id, project_id=project_id, material=material, qty=part, unit=unit,
                batch_id=part_batch, project_material_id=project_material_id) for part_batch, part in parts]
            return made[0]
    resolved_batch_id = batch.id if batch else None
    if not batch:
        fifo_batches = db.execute(
            select(MaterialBatch).where(
                MaterialBatch.user_id == user_id, MaterialBatch.material_id == material.id)
            .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)
        ).scalars().all()
        for b in fifo_batches:
            if free_stock(db, user_id, material.id, b.id) >= qty:
                resolved_batch_id = b.id
                break
    if cut_id:
        cut = db.get(FabricCut, cut_id)
        if not cut or cut.user_id != user_id:
            raise err("not_found", "Отрез не найден", 404)
        need_mm = int((qty * 1000).to_integral_value()) if unit == "m" else None
        if need_mm is not None and need_mm > cut.remaining_length_mm:
            raise err("invalid_fabric_cut", "Отрез короче необходимого количества")
    res = StockReservation(
        user_id=user_id, material_id=material.id, batch_id=resolved_batch_id,
        cut_id=cut_id, project_id=project_id, project_material_id=project_material_id,
        qty=qty, unit=unit, status="active")
    db.add(res)
    db.flush()
    add_movement(db, user_id=user_id, material_id=material.id, type_="reserve", qty=qty,
                 unit=unit, batch_id=res.batch_id, cut_id=cut_id, project_id=project_id,
                 comment="Резервирование")
    price_plan_by_reserved(db, res)
    return res


def price_plan_by_reserved(db: Session, res: StockReservation) -> None:
    """Цена в плане взята из партии, а отложили из другой или из нескольких: берём среднюю отложенного.
    Цену, введённую руками, не трогаем: она не совпадает ни с одной партией."""
    user_id, project_id, material_id = res.user_id, res.project_id, res.material_id
    pm = db.get(ProjectMaterial, res.project_material_id) if res.project_material_id else db.execute(
        select(ProjectMaterial).where(ProjectMaterial.project_id == project_id,
                                      ProjectMaterial.material_id == material_id)).scalars().first()
    if not pm or pm.material_id != material_id or db.execute(select(MaterialConsumption.id).where(
            MaterialConsumption.project_id == project_id, MaterialConsumption.material_id == material_id)).first():
        return
    costs = {b.id: batch_unit_cost(b) for b in db.execute(select(MaterialBatch).where(
        MaterialBatch.user_id == user_id, MaterialBatch.material_id == material_id)).scalars().all()}
    own = [r for r in active_reservations(db, user_id, project_id) if r.material_id == material_id]
    rows = [(Decimal(r.qty), costs.get(r.batch_id)) for r in own]
    if any(c is None for _, c in rows):
        return
    before = [(Decimal(r.qty), costs[r.batch_id]) for r in own if r.id != res.id]
    known = [c for c in costs.values() if c is not None] + ([average_cost(before)] if before else [])
    if pm.planned_unit_cost is None or any(abs(Decimal(pm.planned_unit_cost) - c) < Decimal("0.001") for c in known):
        pm.planned_unit_cost = average_cost(rows)


def average_cost(rows: list[tuple[Decimal, Decimal]]) -> Decimal:
    return (sum(q * c for q, c in rows) / sum(q for q, _ in rows)).quantize(Decimal("0.0001"))


def release_reservation(db: Session, reservation: StockReservation, *, fulfill_qty: Decimal | None = None) -> None:
    if reservation.status != "active":
        return
    reservation.status = "released" if fulfill_qty is None else "fulfilled"
    db.flush()
    add_movement(db, user_id=reservation.user_id, material_id=reservation.material_id,
                 type_="release_reserve", qty=reservation.qty, unit=reservation.unit,
                 batch_id=reservation.batch_id, cut_id=reservation.cut_id,
                 project_id=reservation.project_id, comment="Освобождение резерва")


def active_reservations(db: Session, user_id, project_id=None) -> list[StockReservation]:
    stmt = select(StockReservation).where(
        StockReservation.user_id == user_id, StockReservation.status == "active")
    if project_id:
        stmt = stmt.where(StockReservation.project_id == project_id)
    return list(db.execute(stmt).scalars().all())


def consume(db: Session, *, user_id, project_id, material: Material, qty: Decimal, unit: str,
            batch_id=None, cut_id=None, project_material_id=None, waste_qty: Decimal = Decimal(0),
            idempotency_key=None, comment="Фактический расход") -> MaterialConsumption:
    check_unit(material, unit)
    if qty <= 0:
        raise err("invalid_quantity", "Количество должно быть больше нуля")
    if idempotency_key:
        existing = db.execute(select(MaterialConsumption).where(
            MaterialConsumption.user_id == user_id,
            MaterialConsumption.idempotency_key == idempotency_key)).scalar_one_or_none()
        if existing:
            return existing
    if not batch_id and not cut_id:
        parts = split_by_batches(db, user_id, material.id, qty, project_id)
        if len(parts) > 1:
            first = None
            for i, (part_batch, part) in enumerate(parts):
                cons = consume(
                    db, user_id=user_id, project_id=project_id, material=material, qty=part, unit=unit,
                    batch_id=part_batch, project_material_id=project_material_id,
                    waste_qty=waste_qty if i == 0 else Decimal(0),
                    idempotency_key=idempotency_key if i == 0 else None, comment=comment)
                first = first or cons
            return first
    batch = pick_batch(db, user_id, material.id, qty, batch_id, project_id=project_id)
    actual = actual_stock(db, user_id, material.id, batch.id if batch else None)
    if qty > actual:
        raise err("insufficient_stock", f"Не хватает остатка: доступно {qty_text(actual, unit)}")
    # Нельзя списывать из резерва другого проекта: свободный остаток или свой резерв.
    reserved_other = reserved_stock(db, user_id, material.id, batch.id if batch else None,
                                    exclude_project=project_id)
    free_own = actual - reserved_other
    if qty > free_own:
        raise err("insufficient_free_stock", "Часть материала отложена под другое изделие")
    cut = None
    if cut_id:
        cut = db.get(FabricCut, cut_id)
        if not cut or cut.user_id != user_id:
            raise err("not_found", "Отрез не найден", 404)
        if unit == "m":
            need_mm = int((qty * 1000).to_integral_value())
            if need_mm > cut.remaining_length_mm:
                raise err("invalid_fabric_cut", "Расход превышает длину выбранного отреза")
            cut.remaining_length_mm -= need_mm
            if cut.remaining_length_mm <= 0:
                cut.remaining_length_mm = 0
                cut.status = "consumed"
            cut.version += 1
    elif material.material_type == "fabric" and unit == "m":
        # Если отрез один и он вмещает расход — автоматически списываем с него.
        # Отрез другой партии не трогаем, иначе остатки партии и отреза разойдутся.
        need_mm = int((qty * 1000).to_integral_value())
        active_cuts = db.execute(select(FabricCut).where(
            FabricCut.user_id == user_id,
            FabricCut.material_id == material.id,
            FabricCut.status == "active")).scalars().all()
        active_cuts = [c for c in active_cuts if not batch or c.batch_id in (None, batch.id)]
        if len(active_cuts) == 1 and active_cuts[0].remaining_length_mm >= need_mm:
            cut = active_cuts[0]
            cut.remaining_length_mm -= need_mm
            if cut.remaining_length_mm <= 0:
                cut.remaining_length_mm = 0
                cut.status = "consumed"
            cut.version += 1
    unit_cost = batch_unit_cost(batch)
    cons = MaterialConsumption(
        user_id=user_id, project_id=project_id, project_material_id=project_material_id,
        material_id=material.id, batch_id=batch.id if batch else None,
        cut_id=cut.id if cut else None, actual_qty=qty, waste_qty=waste_qty, unit=unit,
        unit_cost_snapshot=unit_cost, currency=batch.currency if batch else "KZT",
        idempotency_key=idempotency_key)
    db.add(cons)
    db.flush()
    add_movement(db, user_id=user_id, material_id=material.id, type_="consumption", qty=qty,
                 unit=unit, batch_id=cons.batch_id, cut_id=cons.cut_id, project_id=project_id,
                 unit_cost=unit_cost, currency=cons.currency, comment=comment,
                 idempotency_key=f"cons:{idempotency_key}" if idempotency_key else None)
    # Уменьшаем собственный резерв на фактически списанное количество.
    remaining = qty
    # Сначала отложенное из этой же партии, потом из остальных: изделию больше не нужно ни то, ни другое.
    own = [r for r in active_reservations(db, user_id, project_id) if r.material_id == material.id]
    for res in sorted(own, key=lambda r: bool(batch and r.batch_id and r.batch_id != batch.id)):
        if remaining <= 0:
            break
        take = min(remaining, Decimal(res.qty))
        res.qty = Decimal(res.qty) - take
        remaining -= take
        if Decimal(res.qty) <= 0:
            res.status = "fulfilled"
        db.flush()
    sync_batch_cuts(db, batch)
    return cons


def split_by_batches(db: Session, user_id, material_id, qty: Decimal, project_id=None) -> list[tuple[uuid.UUID, Decimal]]:
    """Ни одна партия не вмещает расход, а вместе хватает: делим по партиям. Иначе пусто, дальше решает обычный путь."""
    batches = db.execute(select(MaterialBatch).where(
        MaterialBatch.user_id == user_id, MaterialBatch.material_id == material_id)
        .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().all()
    avail = [(b.id, actual_stock(db, user_id, material_id, b.id)
              - reserved_stock(db, user_id, material_id, b.id, exclude_project=project_id)) for b in batches]
    total = actual_stock(db, user_id, material_id) - reserved_stock(db, user_id, material_id, exclude_project=project_id)
    if qty > total or any(a >= qty for _, a in avail):
        return []
    own_ids = {r.batch_id for r in active_reservations(db, user_id, project_id)
               if project_id and r.material_id == material_id}
    parts, left = [], qty
    for bid, a in sorted(avail, key=lambda x: x[0] not in own_ids):
        take = min(left, a)
        if take > 0:
            parts.append((bid, take))
            left -= take
    return parts if left == 0 else []


def sync_batch_cuts(db: Session, batch: MaterialBatch | None) -> None:
    """Партия кончилась, значит и её отрезов больше нет. Ткань вернули, отрезы снова в деле."""
    if not batch:
        return
    db.flush()
    empty = actual_stock(db, batch.user_id, batch.material_id, batch.id) <= 0
    for cut in db.execute(select(FabricCut).where(
            FabricCut.batch_id == batch.id, FabricCut.remaining_length_mm > 0,
            FabricCut.status == ("active" if empty else "consumed"))).scalars().all():
        cut.status = "consumed" if empty else "active"
        cut.version += 1


def split_cut(db: Session, *, user_id, cut: FabricCut, new_length_mm: int,
              description="") -> FabricCut:
    if new_length_mm <= 0 or new_length_mm >= cut.remaining_length_mm:
        raise err("invalid_fabric_cut", "Некорректная длина новой части отреза")
    cut.remaining_length_mm -= new_length_mm
    cut.version += 1
    new_cut = FabricCut(
        user_id=user_id, material_id=cut.material_id, batch_id=cut.batch_id,
        length_mm=new_length_mm, width_mm=cut.width_mm,
        remaining_length_mm=new_length_mm, is_irregular=cut.is_irregular,
        description=description or cut.description, status="active")
    db.add(new_cut)
    db.flush()
    return new_cut
