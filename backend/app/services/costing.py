"""Себестоимость: Decimal, округление только итогов, неизвестная цена — NULL."""
import uuid
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import (
    Material,
    MaterialBatch,
    MaterialConsumption,
    Project,
    ProjectExpense,
    ProjectMaterial,
    ProjectPattern,
    StockReservation,
    UserSettings,
    WorkSession,
)
from app.services.inventory import batch_unit_cost, get_batch
from app.services.timer import elapsed_seconds

CENT = Decimal("0.01")


def money(value: Decimal | None) -> Decimal | None:
    return None if value is None else Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def _material_name(db: Session, pm: ProjectMaterial) -> str:
    if pm.temp_name:
        return pm.temp_name
    if pm.material_id:
        m = db.get(Material, pm.material_id)
        if m:
            return m.name
    return "Материал"


def project_cost(db: Session, user_id: uuid.UUID, project: Project) -> dict:
    settings = db.execute(select(UserSettings).where(UserSettings.user_id == user_id)).scalar_one_or_none()
    currency = settings.currency if settings else "KZT"

    planned_lines = []
    planned_materials = Decimal(0)
    unknown = False
    for pm in db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == project.id)).scalars().all():
        unit_cost = pm.planned_unit_cost
        if unit_cost is None and pm.batch_id:
            unit_cost = batch_unit_cost(get_batch(db, user_id, pm.batch_id))
        if unit_cost is None and pm.material_id:
            active_res = db.execute(select(StockReservation).where(
                StockReservation.user_id == user_id,
                StockReservation.project_material_id == pm.id,
                StockReservation.status == "active",
                StockReservation.batch_id.is_not(None),
            )).scalars().first()
            if active_res and active_res.batch_id:
                unit_cost = batch_unit_cost(get_batch(db, user_id, active_res.batch_id))
        if unit_cost is None and pm.material_id:
            fifo_batch = db.execute(select(MaterialBatch).where(
                MaterialBatch.user_id == user_id,
                MaterialBatch.material_id == pm.material_id,
                MaterialBatch.unit_cost.is_not(None),
            ).order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().first()
            unit_cost = batch_unit_cost(fifo_batch)
        qty = Decimal(pm.planned_qty or 0)
        line_total = qty * Decimal(unit_cost) if unit_cost is not None else None
        if line_total is None:
            unknown = True
        else:
            planned_materials += line_total
        planned_lines.append({
            "name": _material_name(db, pm), "qty": float(qty), "unit": pm.unit,
            "unit_cost": float(unit_cost) if unit_cost is not None else None,
            "total": float(money(line_total)) if line_total is not None else None,
            "project_material_id": str(pm.id),
        })

    actual_lines = []
    actual_materials = Decimal(0)
    for cons in db.execute(select(MaterialConsumption).where(
            MaterialConsumption.project_id == project.id)).scalars().all():
        qty = Decimal(cons.actual_qty or 0)
        total = qty * Decimal(cons.unit_cost_snapshot) if cons.unit_cost_snapshot is not None else None
        if total is None:
            unknown = True
        else:
            actual_materials += total
        name = "Материал"
        if cons.material_id:
            m = db.get(Material, cons.material_id)
            if m:
                name = m.name
        actual_lines.append({
            "name": name, "qty": float(qty), "unit": cons.unit,
            "unit_cost": float(cons.unit_cost_snapshot) if cons.unit_cost_snapshot is not None else None,
            "total": float(money(total)) if total is not None else None,
            "waste_qty": float(cons.waste_qty or 0),
        })

    sessions = db.execute(select(WorkSession).where(
        WorkSession.project_id == project.id)).scalars().all()
    actual_seconds = 0
    labor = Decimal(0)
    for s in sessions:
        secs = elapsed_seconds(s)
        actual_seconds += secs
        if s.hourly_rate is None:
            if secs > 0:
                unknown = True
        else:
            labor += Decimal(secs) / Decimal(3600) * Decimal(s.hourly_rate)

    planned_labor = None
    if project.planned_duration_seconds and project.hourly_rate is not None:
        planned_labor = (Decimal(project.planned_duration_seconds) / Decimal(3600)
                         * Decimal(project.hourly_rate))
    elif project.planned_duration_seconds:
        unknown = True

    expenses_total = sum(
        (Decimal(e.amount) for e in db.execute(select(ProjectExpense).where(
            ProjectExpense.project_id == project.id)).scalars().all()), Decimal(0))

    pattern_share = Decimal(0)
    for pp in db.execute(select(ProjectPattern).where(
            ProjectPattern.project_id == project.id)).scalars().all():
        if pp.cost_share is not None:
            pattern_share += Decimal(pp.cost_share)

    reserved_materials_value = Decimal(0)
    active_res_rows = db.execute(select(StockReservation).where(
        StockReservation.user_id == user_id,
        StockReservation.project_id == project.id,
        StockReservation.status == "active",
    )).scalars().all()
    for res in active_res_rows:
        unit_c = None
        if res.batch_id:
            unit_c = batch_unit_cost(get_batch(db, user_id, res.batch_id))
        if unit_c is None and res.material_id:
            fifo_b = db.execute(select(MaterialBatch).where(
                MaterialBatch.user_id == user_id,
                MaterialBatch.material_id == res.material_id,
                MaterialBatch.unit_cost.is_not(None),
            ).order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)).scalars().first()
            unit_c = batch_unit_cost(fifo_b)
        if unit_c is not None:
            reserved_materials_value += Decimal(res.qty) * Decimal(unit_c)

    planned_labor_eff = planned_labor if planned_labor is not None else labor
    actual_total = actual_materials + labor + expenses_total + pattern_share
    planned_total = planned_materials + planned_labor_eff + expenses_total + pattern_share
    planned_labor_source = (
        "planned" if planned_labor is not None else ("actual" if labor > 0 else None)
    )
    return {
        "currency": currency,
        "has_unknown_costs": unknown,
        "planned_materials": float(money(planned_materials)),
        "planned_material_lines": planned_lines,
        "planned_labor": float(money(planned_labor)) if planned_labor is not None else None,
        "planned_labor_source": planned_labor_source,
        "planned_duration_seconds": project.planned_duration_seconds,
        "planned_total": float(money(planned_total)),
        "actual_materials": float(money(actual_materials)),
        "reserved_materials_value": float(money(reserved_materials_value)),
        "actual_material_lines": actual_lines,
        "actual_duration_seconds": actual_seconds,
        "labor_cost": float(money(labor)),
        "expenses_total": float(money(expenses_total)),
        "pattern_cost_share": float(money(pattern_share)),
        "actual_total": float(money(actual_total)),
        "delta_total": float(money(actual_total - planned_total)),
    }
