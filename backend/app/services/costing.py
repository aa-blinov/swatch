"""Себестоимость: Decimal, округление только итогов, неизвестная цена — NULL."""
import uuid
from collections import defaultdict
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
from app.services.inventory import batch_unit_cost
from app.services.timer import elapsed_seconds

CENT = Decimal("0.01")


def money(value: Decimal | None) -> Decimal | None:
    return None if value is None else Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


def _chunked(seq: list, size: int = 400):
    for i in range(0, len(seq), size):
        yield seq[i:i + size]


def _material_name_from_map(mat_map: dict[uuid.UUID, Material], pm: ProjectMaterial) -> str:
    if pm.temp_name:
        return pm.temp_name
    if pm.material_id:
        m = mat_map.get(pm.material_id)
        if m:
            return m.name
    return "Материал"


def projects_cost_bulk(
    db: Session,
    user_id: uuid.UUID,
    projects: list[Project],
    *,
    currency: str | None = None,
    preloaded_pms: list[ProjectMaterial] | None = None,
    preloaded_cons: list[MaterialConsumption] | None = None,
    preloaded_sessions: list[WorkSession] | None = None,
    preloaded_expenses: list[ProjectExpense] | None = None,
    preloaded_patterns: list[ProjectPattern] | None = None,
    preloaded_materials: dict[uuid.UUID, Material] | None = None,
    preloaded_reservations: list[StockReservation] | None = None,
    preloaded_batches: list[MaterialBatch] | None = None,
) -> dict[uuid.UUID, dict]:
    if not projects:
        return {}

    proj_ids = [p.id for p in projects]
    proj_set = set(proj_ids)
    use_user_scan = len(proj_ids) > 200

    if currency is None:
        settings = db.execute(
            select(UserSettings).where(UserSettings.user_id == user_id)
        ).scalar_one_or_none()
        currency = settings.currency if settings else "KZT"

    pms_by_proj: dict[uuid.UUID, list[ProjectMaterial]] = defaultdict(list)
    cons_by_proj: dict[uuid.UUID, list[MaterialConsumption]] = defaultdict(list)
    sess_by_proj: dict[uuid.UUID, list[WorkSession]] = defaultdict(list)
    exp_by_proj: dict[uuid.UUID, list[ProjectExpense]] = defaultdict(list)
    pat_by_proj: dict[uuid.UUID, list[ProjectPattern]] = defaultdict(list)
    res_by_proj: dict[uuid.UUID, list[StockReservation]] = defaultdict(list)
    res_by_pm: dict[uuid.UUID, list[StockReservation]] = defaultdict(list)

    mat_ids: set[uuid.UUID] = set()
    batch_ids: set[uuid.UUID] = set()

    if preloaded_pms is not None:
        for pm in preloaded_pms:
            if pm.project_id in proj_set:
                pms_by_proj[pm.project_id].append(pm)
                if pm.material_id:
                    mat_ids.add(pm.material_id)
                if pm.batch_id:
                    batch_ids.add(pm.batch_id)
    if preloaded_cons is not None:
        for cons in preloaded_cons:
            if cons.project_id in proj_set:
                cons_by_proj[cons.project_id].append(cons)
                if cons.material_id:
                    mat_ids.add(cons.material_id)
    if preloaded_sessions is not None:
        for ws in preloaded_sessions:
            if ws.project_id in proj_set:
                sess_by_proj[ws.project_id].append(ws)
    if preloaded_expenses is not None:
        for exp in preloaded_expenses:
            if exp.project_id in proj_set and not exp.archived:
                exp_by_proj[exp.project_id].append(exp)
    if preloaded_patterns is not None:
        for pp in preloaded_patterns:
            if pp.project_id in proj_set:
                pat_by_proj[pp.project_id].append(pp)
    if preloaded_reservations is not None:
        for res in preloaded_reservations:
            if res.project_id in proj_set and res.status == "active":
                res_by_proj[res.project_id].append(res)
                if res.project_material_id and res.batch_id:
                    res_by_pm[res.project_material_id].append(res)
                if res.material_id:
                    mat_ids.add(res.material_id)
                if res.batch_id:
                    batch_ids.add(res.batch_id)

    if use_user_scan:
        if preloaded_pms is None:
            for pm in db.execute(select(ProjectMaterial).where(ProjectMaterial.user_id == user_id)).scalars().all():
                if pm.project_id in proj_set:
                    pms_by_proj[pm.project_id].append(pm)
                    if pm.material_id:
                        mat_ids.add(pm.material_id)
                    if pm.batch_id:
                        batch_ids.add(pm.batch_id)
        if preloaded_cons is None:
            for cons in db.execute(select(MaterialConsumption).where(MaterialConsumption.user_id == user_id)).scalars().all():
                if cons.project_id in proj_set:
                    cons_by_proj[cons.project_id].append(cons)
                    if cons.material_id:
                        mat_ids.add(cons.material_id)
        if preloaded_sessions is None:
            for ws in db.execute(select(WorkSession).where(WorkSession.user_id == user_id)).scalars().all():
                if ws.project_id in proj_set:
                    sess_by_proj[ws.project_id].append(ws)
        if preloaded_expenses is None:
            for exp in db.execute(select(ProjectExpense).where(ProjectExpense.user_id == user_id, ~ProjectExpense.archived)).scalars().all():
                if exp.project_id in proj_set:
                    exp_by_proj[exp.project_id].append(exp)
        if preloaded_patterns is None:
            for pp in db.execute(select(ProjectPattern).where(ProjectPattern.user_id == user_id)).scalars().all():
                if pp.project_id in proj_set:
                    pat_by_proj[pp.project_id].append(pp)
        if preloaded_reservations is None:
            for res in db.execute(
                select(StockReservation).where(
                    StockReservation.user_id == user_id,
                    StockReservation.status == "active",
                )
            ).scalars().all():
                if res.project_id in proj_set:
                    res_by_proj[res.project_id].append(res)
                    if res.project_material_id and res.batch_id:
                        res_by_pm[res.project_material_id].append(res)
                    if res.material_id:
                        mat_ids.add(res.material_id)
                    if res.batch_id:
                        batch_ids.add(res.batch_id)
    else:
        for chunk in _chunked(proj_ids, 400):
            if preloaded_pms is None:
                for pm in db.execute(select(ProjectMaterial).where(ProjectMaterial.project_id.in_(chunk))).scalars().all():
                    pms_by_proj[pm.project_id].append(pm)
                    if pm.material_id:
                        mat_ids.add(pm.material_id)
                    if pm.batch_id:
                        batch_ids.add(pm.batch_id)
            if preloaded_cons is None:
                for cons in db.execute(select(MaterialConsumption).where(MaterialConsumption.project_id.in_(chunk))).scalars().all():
                    cons_by_proj[cons.project_id].append(cons)
                    if cons.material_id:
                        mat_ids.add(cons.material_id)
            if preloaded_sessions is None:
                for ws in db.execute(select(WorkSession).where(WorkSession.project_id.in_(chunk))).scalars().all():
                    sess_by_proj[ws.project_id].append(ws)
            if preloaded_expenses is None:
                for exp in db.execute(select(ProjectExpense).where(ProjectExpense.project_id.in_(chunk), ~ProjectExpense.archived)).scalars().all():
                    exp_by_proj[exp.project_id].append(exp)
            if preloaded_patterns is None:
                for pp in db.execute(select(ProjectPattern).where(ProjectPattern.project_id.in_(chunk))).scalars().all():
                    pat_by_proj[pp.project_id].append(pp)
            if preloaded_reservations is None:
                for res in db.execute(
                    select(StockReservation).where(
                        StockReservation.user_id == user_id,
                        StockReservation.project_id.in_(chunk),
                        StockReservation.status == "active",
                    )
                ).scalars().all():
                    res_by_proj[res.project_id].append(res)
                    if res.project_material_id and res.batch_id:
                        res_by_pm[res.project_material_id].append(res)
                    if res.material_id:
                        mat_ids.add(res.material_id)
                    if res.batch_id:
                        batch_ids.add(res.batch_id)

    mat_map: dict[uuid.UUID, Material] = dict(preloaded_materials) if preloaded_materials else {}
    batch_map: dict[uuid.UUID, MaterialBatch] = {}
    fifo_cost_by_mat: dict[uuid.UUID, Decimal] = {}
    mat_id_list = list(mat_ids)
    missing_mat_ids = [mid for mid in mat_id_list if mid not in mat_map]

    for chunk in _chunked(missing_mat_ids, 400):
        for m in db.execute(select(Material).where(Material.id.in_(chunk))).scalars().all():
            mat_map[m.id] = m
    if preloaded_batches is not None:
        sorted_batches = sorted(
            preloaded_batches,
            key=lambda b: (
                b.purchased_at.timestamp() if b.purchased_at else 0.0,
                b.created_at.timestamp() if b.created_at else 0.0,
            ),
        )
        for b in sorted_batches:
            if b.material_id in mat_ids or b.id in batch_ids:
                batch_map[b.id] = b
                if b.unit_cost is not None and b.material_id not in fifo_cost_by_mat:
                    fifo_cost_by_mat[b.material_id] = batch_unit_cost(b)
    else:
        for chunk in _chunked(mat_id_list, 400):
            for b in db.execute(
                select(MaterialBatch)
                .where(MaterialBatch.user_id == user_id, MaterialBatch.material_id.in_(chunk))
                .order_by(MaterialBatch.purchased_at, MaterialBatch.created_at)
            ).scalars().all():
                batch_map[b.id] = b
                if b.unit_cost is not None and b.material_id not in fifo_cost_by_mat:
                    fifo_cost_by_mat[b.material_id] = batch_unit_cost(b)

    missing_batch_ids = [bid for bid in batch_ids if bid not in batch_map]
    for chunk in _chunked(missing_batch_ids, 400):
        for b in db.execute(
            select(MaterialBatch).where(
                MaterialBatch.user_id == user_id,
                MaterialBatch.id.in_(chunk),
            )
        ).scalars().all():
            batch_map[b.id] = b

    out: dict[uuid.UUID, dict] = {}
    for project in projects:
        planned_lines = []
        planned_materials = Decimal(0)
        unknown = False

        for pm in pms_by_proj.get(project.id, []):
            unit_cost = pm.planned_unit_cost
            if unit_cost is None and pm.batch_id and pm.batch_id in batch_map:
                unit_cost = batch_unit_cost(batch_map[pm.batch_id])
            if unit_cost is None and pm.material_id:
                pm_res_list = res_by_pm.get(pm.id, [])
                if pm_res_list:
                    first_res = pm_res_list[0]
                    if first_res.batch_id and first_res.batch_id in batch_map:
                        unit_cost = batch_unit_cost(batch_map[first_res.batch_id])
            if unit_cost is None and pm.material_id:
                unit_cost = fifo_cost_by_mat.get(pm.material_id)
            qty = Decimal(pm.planned_qty or 0)
            line_total = qty * Decimal(unit_cost) if unit_cost is not None else None
            if line_total is None:
                unknown = True
            else:
                planned_materials += line_total
            planned_lines.append({
                "name": _material_name_from_map(mat_map, pm),
                "qty": float(qty),
                "unit": pm.unit,
                "unit_cost": float(unit_cost) if unit_cost is not None else None,
                "total": float(money(line_total)) if line_total is not None else None,
                "project_material_id": str(pm.id),
            })

        actual_lines = []
        actual_materials = Decimal(0)
        for cons in cons_by_proj.get(project.id, []):
            qty = Decimal(cons.actual_qty or 0)
            total = qty * Decimal(cons.unit_cost_snapshot) if cons.unit_cost_snapshot is not None else None
            if total is None:
                unknown = True
            else:
                actual_materials += total
            name = "Материал"
            if cons.material_id:
                m = mat_map.get(cons.material_id)
                if m:
                    name = m.name
            actual_lines.append({
                "name": name,
                "qty": float(qty),
                "unit": cons.unit,
                "unit_cost": float(cons.unit_cost_snapshot) if cons.unit_cost_snapshot is not None else None,
                "total": float(money(total)) if total is not None else None,
                "waste_qty": float(cons.waste_qty or 0),
            })

        actual_seconds = 0
        labor = Decimal(0)
        for s in sess_by_proj.get(project.id, []):
            secs = elapsed_seconds(s)
            actual_seconds += secs
            if s.hourly_rate is None:
                if secs > 0:
                    unknown = True
            else:
                labor += Decimal(secs) / Decimal(3600) * Decimal(s.hourly_rate)

        planned_labor = None
        if project.planned_duration_seconds and project.hourly_rate is not None:
            planned_labor = (
                Decimal(project.planned_duration_seconds) / Decimal(3600)
                * Decimal(project.hourly_rate)
            )
        elif project.planned_duration_seconds:
            unknown = True

        expenses_total = sum(
            (Decimal(e.amount) for e in exp_by_proj.get(project.id, [])),
            Decimal(0),
        )
        pattern_share = sum(
            (Decimal(pp.cost_share) for pp in pat_by_proj.get(project.id, []) if pp.cost_share is not None),
            Decimal(0),
        )

        reserved_materials_value = Decimal(0)
        for res in res_by_proj.get(project.id, []):
            unit_c = None
            if res.batch_id and res.batch_id in batch_map:
                unit_c = batch_unit_cost(batch_map[res.batch_id])
            if unit_c is None and res.material_id:
                unit_c = fifo_cost_by_mat.get(res.material_id)
            if unit_c is not None:
                reserved_materials_value += Decimal(res.qty) * Decimal(unit_c)

        planned_labor_eff = planned_labor if planned_labor is not None else labor
        # Изделие готово, а часы или расход не записаны: ноль завысил бы прибыль, берём план
        finished = project.status == "completed"
        # Таймер, включённый на секунды, тоже не запись работы
        labor_from_plan = finished and actual_seconds < 60 and bool(planned_labor)
        used = {c.material_id for c in cons_by_proj.get(project.id, [])}
        fact_plan_lines = [
            line for pm, line in zip(pms_by_proj.get(project.id, []), planned_lines, strict=True)
            if finished and line["total"] and (pm.material_id is None or pm.material_id not in used)]
        unrecorded = sum((Decimal(str(line["total"])) for line in fact_plan_lines), Decimal(0))
        materials_from_plan = unrecorded > 0
        fact_materials = actual_materials + unrecorded
        fact_labor = planned_labor if labor_from_plan else labor
        actual_total = fact_materials + fact_labor + expenses_total + pattern_share
        planned_total = planned_materials + planned_labor_eff + expenses_total + pattern_share
        planned_labor_source = (
            "planned" if planned_labor is not None else ("actual" if labor > 0 else None)
        )
        out[project.id] = {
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
            "fact_materials": float(money(fact_materials)),
            "fact_labor": float(money(fact_labor)),
            "labor_from_plan": labor_from_plan,
            "materials_from_plan": materials_from_plan,
            "fact_plan_lines": fact_plan_lines,
            "delta_total": float(money(actual_total - planned_total)),
        }
    return out


def project_cost(db: Session, user_id: uuid.UUID, project: Project) -> dict:
    return projects_cost_bulk(db, user_id, [project])[project.id]
