import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import err
from app.database.models import MaterialConsumption, Project, ProjectCostSnapshot, UserSettings
from app.services.costing import project_cost
from app.services.inventory import (
    active_reservations,
    consume,
    get_material,
    price_plan_by_stock,
    release_reservation,
)
from app.services.orders import sync_project_order
from app.services.timer import active_session

# idea -> planned/waiting/in_progress/cancelled/archived; in_progress -> paused/completed/...
TRANSITIONS: dict[str, set[str]] = {
    "idea": {"planned", "waiting_materials", "in_progress", "cancelled", "archived"},
    "planned": {"waiting_materials", "in_progress", "cancelled", "archived", "idea"},
    "waiting_materials": {"planned", "in_progress", "cancelled", "archived"},
    "in_progress": {"paused", "completed", "cancelled", "archived"},
    "paused": {"in_progress", "completed", "cancelled", "archived"},
    "completed": {"archived", "in_progress"},
    "archived": {"idea", "planned", "in_progress", "completed"},
    "cancelled": {"idea", "archived"},
}


def get_project(db: Session, user_id: uuid.UUID, project_id: uuid.UUID) -> Project:
    p = db.get(Project, project_id)
    if not p or p.user_id != user_id:
        raise err("not_found", "Изделие не найдено", 404)
    return p


STATUS_NAMES = {
    "idea": "Идея", "planned": "Планируется", "waiting_materials": "Ожидает материалы", "in_progress": "В работе",
    "paused": "Пауза", "completed": "Завершено", "archived": "В архиве", "cancelled": "Отменено",
}


def change_status(db: Session, *, user_id, project: Project, new_status: str) -> Project:
    if new_status == project.status:
        return project
    if new_status not in TRANSITIONS.get(project.status, set()):
        raise err("invalid_project_status",
                  f"Из статуса «{STATUS_NAMES.get(project.status, project.status)}» нельзя перейти в «{STATUS_NAMES.get(new_status, new_status)}»", 409)
    if project.status == "archived" and project.completed_at and new_status in ("idea", "completed"):
        new_status = "completed"  # достали из архива уже сшитое: ткань и расчёт у него на месте
    elif new_status == "completed":
        return complete_project(db, user_id=user_id, project=project, consumptions=[])
    if new_status in ("cancelled", "archived"):
        for res in active_reservations(db, user_id, project.id):
            release_reservation(db, res)
    project.status = new_status
    if new_status == "archived":
        project.archived = True
        project.archived_at = datetime.now(UTC)
    elif project.archived and new_status != "archived":
        project.archived = False
        project.archived_at = None
    if new_status != "archived" and new_status != "completed":
        project.completed_at = None
    project.version += 1
    db.flush()
    if new_status == "in_progress":
        sync_project_order(db, project)
    return project


def complete_project(db: Session, *, user_id, project: Project, consumptions: list[dict],
                     preview: bool = False) -> Project:
    """Атомарное завершение: списания, освобождение резервов, снимок себестоимости."""
    existing = db.execute(select(ProjectCostSnapshot).where(
        ProjectCostSnapshot.project_id == project.id)).scalar_one_or_none()
    if project.status == "completed" and existing:
        return project  # идемпотентно: снимок уже создан, повторных списаний нет
    sess = active_session(db, user_id)
    if sess and sess.project_id == project.id and not preview:
        raise err("project_has_active_timer",
                  "Остановите таймер перед завершением изделия", 409)
    for item in consumptions:
        material = get_material(db, user_id, uuid.UUID(str(item["material_id"])))
        consume(
            db, user_id=user_id, project_id=project.id, material=material,
            qty=Decimal(str(item["actual_qty"])), unit=item.get("unit") or material.base_unit,
            batch_id=uuid.UUID(str(item["batch_id"])) if item.get("batch_id") else None,
            cut_id=uuid.UUID(str(item["cut_id"])) if item.get("cut_id") else None,
            project_material_id=uuid.UUID(str(item["project_material_id"])) if item.get("project_material_id") else None,
            waste_qty=Decimal(str(item.get("waste_qty", 0))),
            idempotency_key=item.get("idempotency_key"))
    for res in active_reservations(db, user_id, project.id):
        release_reservation(db, res)
    project.status = "completed"
    project.completed_at = datetime.now(UTC)
    project.archived = False
    project.archived_at = None
    project.version += 1
    db.flush()
    # После возврата в работу снимок уже есть: обновляем его, второй на изделие не создать
    refresh_cost_snapshot_if_completed(db, user_id=user_id, project=project)
    return project


def refresh_cost_snapshot_if_completed(
    db: Session, *, user_id: uuid.UUID, project: Project
) -> ProjectCostSnapshot | None:
    """Пересчитывает снимок себестоимости, если изделие завершено или снимок уже существует."""
    existing = db.execute(select(ProjectCostSnapshot).where(
        ProjectCostSnapshot.project_id == project.id)).scalar_one_or_none()
    if project.status != "completed" and existing is None:
        return None
    cost = project_cost(db, user_id, project)
    settings = db.execute(select(UserSettings).where(UserSettings.user_id == user_id)).scalar_one_or_none()
    currency = cost["currency"] or (settings.currency if settings else "KZT")
    if existing is not None:
        existing.breakdown = cost
        existing.total_cost = Decimal(str(cost["actual_total"]))
        existing.has_unknown_costs = bool(cost["has_unknown_costs"])
        existing.currency = currency
        existing.version_no = int(existing.version_no or 1) + 1
        snap = existing
    else:
        snap = ProjectCostSnapshot(
            user_id=user_id, project_id=project.id, version_no=1,
            currency=currency, breakdown=cost,
            total_cost=Decimal(str(cost["actual_total"])),
            has_unknown_costs=bool(cost["has_unknown_costs"]))
        db.add(snap)
    db.flush()
    return snap


def release_surplus(db: Session, project: Project, pm) -> None:
    """Отложено больше, чем нужно по плану: лишнее возвращаем на склад, иначе при выдаче спишется прежний объём."""
    used = db.scalar(select(func.coalesce(func.sum(MaterialConsumption.actual_qty), 0)).where(
        MaterialConsumption.project_material_id == pm.id))
    need = max(Decimal(0), Decimal(pm.planned_qty) - Decimal(used))
    for res in active_reservations(db, project.user_id, project.id):
        if res.project_material_id != pm.id:
            continue
        if need <= 0:
            release_reservation(db, res)
        res.qty = min(Decimal(res.qty), need) if need > 0 else res.qty
        need = max(Decimal(0), need - Decimal(res.qty))
    db.flush()


def scale_plan(db: Session, project: Project, factor: Decimal) -> None:
    """Штук в заказе стало больше или меньше: ткань и часы изделия меняем во столько же раз."""
    from app.database.models import ProjectMaterial
    if project.status in ("completed", "cancelled", "archived"):
        return
    for pm in db.execute(select(ProjectMaterial).where(ProjectMaterial.project_id == project.id)).scalars().all():
        pm.planned_qty = (Decimal(pm.planned_qty or 0) * factor).quantize(Decimal("0.01"))
        release_surplus(db, project, pm)
        price_plan_by_stock(db, pm, copied=True)
    if project.planned_duration_seconds:
        project.planned_duration_seconds = round(project.planned_duration_seconds * factor)


def duplicate_project(db: Session, *, user_id, project: Project) -> Project:
    from app.database.models import ProjectMaterial
    new = Project(
        user_id=user_id, name=f"{project.name} (копия)", project_type=project.project_type,
        size=project.size, description=project.description, status="idea",
        tags=list(project.tags or []), notes=project.notes,
        hourly_rate=project.hourly_rate, markup=project.markup,
        planned_duration_seconds=project.planned_duration_seconds,
        primary_media_id=project.primary_media_id)
    db.add(new)
    db.flush()
    for pm in db.execute(select(ProjectMaterial).where(
            ProjectMaterial.project_id == project.id)).scalars().all():
        copy = ProjectMaterial(
            user_id=user_id, project_id=new.id, material_id=pm.material_id,
            temp_name=pm.temp_name, planned_qty=pm.planned_qty, unit=pm.unit,
            planned_unit_cost=pm.planned_unit_cost, comment=pm.comment)
        db.add(copy)
        db.flush()
        price_plan_by_stock(db, copy, copied=True)
    db.flush()
    return new
