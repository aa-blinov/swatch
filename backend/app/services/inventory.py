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
    Project,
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


def same_cost(a, b) -> bool:
    return a is not None and b is not None and abs(Decimal(a) - Decimal(b)) < Decimal("0.001")


def plans_priced_by_stock(db: Session, user_id, material_id) -> list[ProjectMaterial]:
    """Строки плана с ценой от склада, а не от руки: после покупки их надо оценить заново, от них считают цену клиенту."""
    spent = select(MaterialConsumption.id).where(
        MaterialConsumption.project_id == ProjectMaterial.project_id, MaterialConsumption.material_id == material_id).exists()
    rows = db.execute(select(ProjectMaterial).join(Project, Project.id == ProjectMaterial.project_id).where(
        ProjectMaterial.user_id == user_id, ProjectMaterial.material_id == material_id, ProjectMaterial.batch_id.is_(None),
        ProjectMaterial.planned_unit_cost.is_not(None), ~spent,
        Project.status.notin_(["completed", "cancelled", "archived"]))).scalars().all()
    out = []
    for pm in rows:
        price = stock_price(db, user_id, pm.project_id, material_id, Decimal(pm.planned_qty or 0))
        if same_cost(pm.planned_unit_cost, price):
            out.append(pm)
    return out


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
    auto_priced = plans_priced_by_stock(db, user_id, material.id)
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
    for pm in auto_priced:
        pm.planned_unit_cost = stock_price(db, user_id, pm.project_id, material.id, Decimal(pm.planned_qty))
    return batch


def _batches(db: Session, user_id, material_id) -> list[MaterialBatch]:
    return list(db.execute(select(MaterialBatch).where(
        MaterialBatch.user_id == user_id, MaterialBatch.material_id == material_id)
        .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().all())


def _spread_decrease(db: Session, user_id, material_id, qty: Decimal) -> list[tuple[uuid.UUID, Decimal]]:
    """С каких партий убавить: сначала свободное, потом отложенное, остаток с последней."""
    parts, left = take_from_batches(db, user_id, material_id, qty)
    taken = dict(parts)
    for b in _batches(db, user_id, material_id):
        part = min(left, actual_stock(db, user_id, material_id, b.id) - taken.get(b.id, Decimal(0)))
        if part > 0:
            taken[b.id] = taken.get(b.id, Decimal(0)) + part
            left -= part
    if left > 0:
        taken[b.id] = taken.get(b.id, Decimal(0)) + left
    return list(taken.items())


def settle_unbatched(db: Session, user_id, material_id) -> None:
    """Старые правки остатка записаны без партии: общий остаток они меняли, а списывали мимо них.
    Раскладываем по партиям, чтобы сумма партий снова равнялась остатку."""
    batches = _batches(db, user_id, material_id)
    if not batches:
        return
    loose = db.execute(select(StockMovement).where(
        StockMovement.user_id == user_id, StockMovement.material_id == material_id, StockMovement.batch_id.is_(None),
        StockMovement.type.notin_(["reserve", "release_reserve"]))).scalars().all()
    grows = [mv for mv in loose if mv.type in INCREASE_TYPES or (mv.type == "adjustment" and mv.qty >= 0)]
    for mv in grows:
        mv.batch_id = batches[-1].id
    db.flush()
    for mv in loose:
        if mv in grows:
            continue
        sign = -1 if mv.type == "adjustment" else 1
        (first, qty), *rest = _spread_decrease(db, user_id, material_id, abs(Decimal(mv.qty)))
        mv.batch_id, mv.qty = first, sign * qty
        for batch_id, part in rest:
            db.add(StockMovement(
                user_id=user_id, material_id=material_id, batch_id=batch_id, project_id=mv.project_id, type=mv.type,
                qty=sign * part, unit=mv.unit, unit_cost_snapshot=mv.unit_cost_snapshot, currency=mv.currency,
                comment=mv.comment, created_at=mv.created_at))
        db.flush()


def level_cuts(db: Session, batch: MaterialBatch | None, delta: Decimal, unit: str) -> None:
    """Остаток партии изменили не через отрез: подгоняем отрезы, чтобы метры в них не расходились со складом."""
    if not batch or unit != "m":
        return
    db.flush()
    cuts = db.execute(select(FabricCut).where(
        FabricCut.batch_id == batch.id, FabricCut.status.in_(["active", "consumed"]))).scalars().all()
    stock = int(actual_stock(db, batch.user_id, batch.material_id, batch.id) * 1000)
    gap = stock - sum(c.remaining_length_mm for c in cuts if c.status == "active")
    if delta > 0:
        gap = min(gap, int(delta * 1000))
        if len(cuts) == 1 and gap > 0:  # кусок один, значит он и оказался длиннее
            cuts[0].length_mm = max(cuts[0].length_mm, cuts[0].remaining_length_mm + gap)
        for c in sorted(cuts, key=lambda c: c.status != "active"):
            part = min(gap, c.length_mm - c.remaining_length_mm)
            if part > 0:
                c.remaining_length_mm += part
                c.status = "active"
                c.version += 1
                gap -= part
    elif gap < 0:
        held = set(db.execute(select(StockReservation.cut_id).where(
            StockReservation.batch_id == batch.id, StockReservation.status == "active",
            StockReservation.cut_id.is_not(None))).scalars().all())
        for c in sorted((c for c in cuts if c.status == "active"), key=lambda c: (c.id in held, c.remaining_length_mm)):
            part = min(-gap, c.remaining_length_mm)
            if part > 0:
                c.remaining_length_mm -= part
                c.status = "active" if c.remaining_length_mm else "consumed"
                c.version += 1
                gap += part
    sync_batch_cuts(db, batch)


def adjust_stock(db: Session, *, user_id, material: Material, delta: Decimal, unit: str, batch_id=None,
                 comment="", idempotency_key=None) -> StockMovement:
    """Правка остатка всегда ложится на партии: расход и резерв считают только по ним."""
    check_unit(material, unit)
    settle_unbatched(db, user_id, material.id)
    batch = get_batch(db, user_id, batch_id)
    if batch and batch.material_id != material.id:
        raise err("not_found", "Партия не найдена", 404)
    if actual_stock(db, user_id, material.id, batch.id if batch else None) + delta < 0:
        raise err("insufficient_stock", "Корректировка уводит остаток в минус")
    if batch:
        parts = [(batch.id, delta)]
    elif delta < 0 and _batches(db, user_id, material.id):
        parts = [(bid, -qty) for bid, qty in _spread_decrease(db, user_id, material.id, -delta)]
    elif delta > 0:
        known = _batches(db, user_id, material.id)
        if not known:
            known = [MaterialBatch(user_id=user_id, material_id=material.id, qty_received=delta, unit=unit,
                                   supplier="", purchased_at=datetime.now(UTC), comment=comment)]
            db.add(known[0])
            db.flush()
        parts = [(known[-1].id, delta)]
    else:
        parts = [(None, delta)]
    first = None
    for bid, part in parts:
        mv = add_movement(db, user_id=user_id, material_id=material.id, type_="adjustment", qty=part, unit=unit,
                          batch_id=bid, comment=comment, idempotency_key=None if first else idempotency_key)
        first = first or mv
        level_cuts(db, get_batch(db, user_id, bid), part, unit)
    return first


def get_cut(db: Session, user_id, material: Material, cut_id, qty: Decimal, unit: str, project_id,
            message: str) -> FabricCut | None:
    """Выбранный отрез: свой, этого материала, и за вычетом отложенного под другие изделия его хватает."""
    if not cut_id:
        return None
    cut = db.get(FabricCut, cut_id)
    if not cut or cut.user_id != user_id or cut.material_id != material.id or cut.status != "active":
        raise err("not_found", "Отрез не найден", 404)
    if unit == "m":
        need_mm = int((qty * 1000).to_integral_value())
        if need_mm > cut.remaining_length_mm:
            raise err("invalid_fabric_cut", message)
        others = select(func.coalesce(func.sum(StockReservation.qty), 0)).where(
            StockReservation.cut_id == cut.id, StockReservation.status == "active")
        if project_id:
            others = others.where(StockReservation.project_id != project_id)
        if need_mm > cut.remaining_length_mm - int(Decimal(db.execute(others).scalar_one()) * 1000):
            raise err("insufficient_free_stock", "Этот отрез отложен под другое изделие")
    return cut


def create_reservation(db: Session, *, user_id, project_id, material: Material, qty: Decimal,
                       unit: str, batch_id=None, cut_id=None,
                       project_material_id=None) -> StockReservation:
    check_unit(material, unit)
    if qty <= 0:
        raise err("invalid_quantity", "Количество должно быть больше нуля")
    settle_unbatched(db, user_id, material.id)
    cut = get_cut(db, user_id, material, cut_id, qty, unit, None, "Отрез короче необходимого количества")
    if cut and cut.batch_id and free_stock(db, user_id, material.id, cut.batch_id) >= qty:
        batch_id = cut.batch_id  # выбрали отрез, значит и партию: у неё своя цена
    batch = get_batch(db, user_id, batch_id) if batch_id else None
    if batch and batch.material_id != material.id:
        raise err("not_found", "Партия не найдена", 404)
    free = free_stock(db, user_id, material.id, batch.id if batch else None)
    if qty > free:
        raise err("insufficient_free_stock",
                  f"Не хватает свободного остатка: доступно {qty_text(free, unit)}")
    if not batch and not cut_id:
        # Каждая партия своей строкой: видно, где отложено, и расчёт берёт её цену
        parts, _ = take_from_batches(db, user_id, material.id, qty)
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
    # ponytail: если остаток менялся между планом и этим шагом, оценка не совпадёт и цена сочтётся ручной
    planned = Decimal(pm.planned_qty or 0)
    estimate = stock_price(db, user_id, project_id, material_id, planned, without=res.id)
    known += [estimate] if estimate is not None else []
    if pm.planned_unit_cost is None or any(same_cost(pm.planned_unit_cost, c) for c in known):
        pm.planned_unit_cost = stock_price(db, user_id, project_id, material_id, planned) or average_cost(rows)


def stock_price(db: Session, user_id, project_id, material_id, qty: Decimal, *, without=None) -> Decimal | None:
    """Во сколько обойдётся единица, если взять qty со склада; чего не хватает, считаем по цене последней партии."""
    costs = {b.id: batch_unit_cost(b) for b in db.execute(select(MaterialBatch).where(
        MaterialBatch.user_id == user_id, MaterialBatch.material_id == material_id)
        .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().all() if b.unit_cost is not None}
    if qty <= 0 or not costs:
        return None
    parts, left = take_from_batches(db, user_id, material_id, qty, project_id, without=without)
    rows = [(part, costs[bid]) for bid, part in parts if bid in costs]
    if left > 0 or not rows:
        rows.append((left or qty, list(costs.values())[-1]))
    return average_cost(rows)


def plan_price(db: Session, pm: ProjectMaterial) -> Decimal | None:
    """Честная цена строки плана: списанное по факту, остальное по партиям, из которых его возьмут."""
    spent = [(Decimal(c.actual_qty), c.unit_cost_snapshot) for c in db.execute(select(MaterialConsumption).where(
        MaterialConsumption.project_id == pm.project_id, MaterialConsumption.material_id == pm.material_id)).scalars().all()]
    left = Decimal(pm.planned_qty or 0) - sum(q for q, _ in spent)
    rest = stock_price(db, pm.user_id, pm.project_id, pm.material_id, left) if left > 0 or not spent else None
    if not spent:
        return rest
    rows = [(q, Decimal(c)) for q, c in spent if c is not None]
    if left > 0 and rest is not None:
        rows.append((left, rest))
    return average_cost(rows) if rows else rest


def price_plan_by_stock(db: Session, pm: ProjectMaterial, *, copied=False) -> None:
    """Ткань ещё не отложена: цену партии, где её не хватит, заменяем настоящей. Ручную цену не трогаем."""
    if not pm.material_id or pm.batch_id:
        return
    costs = [Decimal(c) for c in db.execute(select(MaterialBatch.unit_cost).where(
        MaterialBatch.user_id == pm.user_id, MaterialBatch.material_id == pm.material_id,
        MaterialBatch.unit_cost.is_not(None))).scalars().all()]
    price = stock_price(db, pm.user_id, pm.project_id, pm.material_id, Decimal(pm.planned_qty or 0))
    if price is None:
        return
    now = pm.planned_unit_cost
    # В копии могла остаться средняя по партиям прошлого изделия, она лежит между их ценами
    if now is None or now in costs or (copied and min(costs) <= now <= max(costs)):
        pm.planned_unit_cost = price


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
    settle_unbatched(db, user_id, material.id)
    cut = get_cut(db, user_id, material, cut_id, qty, unit, project_id, "Расход превышает длину выбранного отреза")
    if cut and cut.batch_id and actual_stock(db, user_id, material.id, cut.batch_id) >= qty:
        batch_id = cut.batch_id  # списываем ту партию, от которой режут, и по её цене
    if not batch_id and not cut_id:
        parts, missing = take_from_batches(db, user_id, material.id, qty, project_id)
        if len(parts) == 1 and not missing:
            batch_id = parts[0][0]
        elif parts and not missing:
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
    if batch and batch.material_id != material.id:
        raise err("not_found", "Партия не найдена", 404)
    actual = actual_stock(db, user_id, material.id, batch.id if batch else None)
    if qty > actual:
        raise err("insufficient_stock", f"Не хватает остатка: доступно {qty_text(actual, unit)}")
    # Нельзя списывать из резерва другого проекта: свободный остаток или свой резерв.
    reserved_other = reserved_stock(db, user_id, material.id, batch.id if batch else None,
                                    exclude_project=project_id)
    free_own = actual - reserved_other
    if qty > free_own:
        raise err("insufficient_free_stock", "Часть материала отложена под другое изделие")
    if cut:
        if unit == "m":
            need_mm = int((qty * 1000).to_integral_value())
            cut.remaining_length_mm -= need_mm
            if cut.remaining_length_mm <= 0:
                cut.remaining_length_mm = 0
                cut.status = "consumed"
            cut.version += 1
    elif material.material_type == "fabric" and unit == "m":
        # Отрез не выбрали: берём единственный или самый короткий, которого хватает.
        # Отрез другой партии не трогаем, иначе остатки партии и отреза разойдутся.
        need_mm = int((qty * 1000).to_integral_value())
        active_cuts = db.execute(select(FabricCut).where(
            FabricCut.user_id == user_id,
            FabricCut.material_id == material.id,
            FabricCut.status == "active")).scalars().all()
        active_cuts = [c for c in active_cuts if not batch or c.batch_id in (None, batch.id)]
        # Отложенное под другие изделия в отрезе не трогаем
        held: dict = {}
        for cid, pid, res_qty in db.execute(select(
                StockReservation.cut_id, StockReservation.project_id, StockReservation.qty).where(
                StockReservation.user_id == user_id, StockReservation.material_id == material.id,
                StockReservation.status == "active", StockReservation.cut_id.is_not(None))).all():
            if pid != project_id:
                held[cid] = held.get(cid, 0) + int(Decimal(res_qty) * 1000)
            else:
                held.setdefault(cid, 0)
        spare = {c.id: max(0, c.remaining_length_mm - held.get(c.id, 0)) for c in active_cuts}
        # Отрезов не должно стать больше, чем самой ткани
        excess = sum(c.remaining_length_mm for c in active_cuts) - int((actual - qty) * 1000)
        fitting = [c for c in active_cuts if spare[c.id] >= need_mm]
        taken = []
        if fitting and (len(active_cuts) == 1 or excess > 0):
            # Сначала свой отложенный, потом самый короткий
            cut = min(fitting, key=lambda c: (held.get(c.id) != 0, c.remaining_length_mm))
            taken = [(cut, need_mm)]
        else:
            # Целиком ни один не подошёл: собираем из нескольких, с коротких
            for c in sorted(active_cuts, key=lambda c: c.remaining_length_mm):
                part = min(spare[c.id], excess)
                if part > 0:
                    taken.append((c, part))
                    excess -= part
        for c, part in taken:
            c.remaining_length_mm -= part
            if c.remaining_length_mm <= 0:
                c.remaining_length_mm = 0
                c.status = "consumed"
            c.version += 1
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
    for res in sorted(own, key=lambda r: (
            bool(cut and r.cut_id != cut.id), bool(batch and r.batch_id and r.batch_id != batch.id))):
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


def take_from_batches(db: Session, user_id, material_id, qty: Decimal, project_id=None, *,
                      without=None) -> tuple[list[tuple[uuid.UUID, Decimal]], Decimal]:
    """Из каких партий уйдёт расход: сначала отложенное под изделие, остальное из ранней, где хватает,
    иначе по очереди. Второе значение: сколько не нашлось. without: считать, будто этого отложенного ещё нет."""
    batches = db.execute(select(MaterialBatch).where(
        MaterialBatch.user_id == user_id, MaterialBatch.material_id == material_id)
        .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().all()
    avail = {b.id: max(Decimal(0), actual_stock(db, user_id, material_id, b.id)
                       - reserved_stock(db, user_id, material_id, b.id, exclude_project=project_id)) for b in batches}
    own: dict[uuid.UUID, Decimal] = {}
    for r in active_reservations(db, user_id, project_id) if project_id else []:
        if r.material_id == material_id and r.batch_id in avail and r.id != without:
            own[r.batch_id] = own.get(r.batch_id, Decimal(0)) + Decimal(r.qty)
    parts: dict[uuid.UUID, Decimal] = {}
    left = qty

    def take(bid, limit):
        nonlocal left
        part = min(left, limit, avail[bid])
        if part > 0:
            parts[bid] = parts.get(bid, Decimal(0)) + part
            avail[bid] -= part
            left -= part
    for b in batches:
        take(b.id, own.get(b.id, Decimal(0)))
    order = sorted(avail, key=lambda bid: bid not in own)
    if left > 0 and (whole := next((bid for bid in order if avail[bid] >= left), None)):
        take(whole, left)
    for bid in order:
        take(bid, left)
    return list(parts.items()), left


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
