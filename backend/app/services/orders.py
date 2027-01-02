"""Деньги, сроки и статус заказа."""
import re
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import err
from app.database.models import Order, OrderPayment, OrderProject, Project, ProjectExpense
from app.services.inventory import aware

ACTIVE = ("new", "confirmed", "waiting_materials", "in_work", "ready")


def balance_due(o: Order) -> Decimal | None:
    """Сколько должен клиент. У отменённого заказа долга нет."""
    if o.total_price is None:
        return None
    if o.status == "cancelled":
        return Decimal(0)
    return max(Decimal(0), Decimal(o.total_price) - Decimal(o.prepayment or 0))


def is_overdue(o: Order, now: datetime | None = None) -> bool:
    """«Готов» не просрочен: вещь сшита и ждёт клиента."""
    if o.archived or o.status not in ACTIVE or o.status == "ready" or o.deadline is None:
        return False
    return aware(o.deadline).replace(hour=23, minute=59, second=59) < (now or datetime.now(UTC))


def add_payment(db: Session, o: Order, amount: Decimal, *, method="", note="", paid_at=None) -> None:
    staff = db.info.get("staff")
    if staff and amount < 0:
        raise err("owner_only", "Возврат оформляет владелец мастерской", 403)
    paid = Decimal(o.prepayment or 0) + amount
    if paid < 0:
        raise err("invalid_payment", "Вернуть можно не больше, чем оплачено", 400)
    if amount > 0 and o.total_price is not None and paid > Decimal(o.total_price):
        raise err("prepayment_exceeds_price", "Сумма больше остатка по заказу", 400)
    db.add(OrderPayment(user_id=o.user_id, order_id=o.id, amount=amount, method=method, note=note,
                        author=(staff.display_name or staff.username) if staff else "",
                        paid_at=paid_at or datetime.now(UTC)))
    o.prepayment = paid


def piecework_due(o: Order) -> Decimal:
    """Сколько положено швее. За отменённый заказ остаётся только то, что уже отдали."""
    if o.status == "cancelled":
        return Decimal(o.assignee_paid or 0)
    return Decimal(o.assignee_rate or 0) * (o.quantity or 1) if o.assignee else Decimal(0)


def sync_piecework(db: Session, o: Order) -> list[Project]:
    """Сдельная оплата это расход изделий заказа, иначе прибыль завышена. Делим по числу штук, остаток последнему."""
    db.flush()
    rows = db.execute(select(Project, OrderProject.quantity).join(OrderProject, OrderProject.project_id == Project.id).where(
        OrderProject.order_id == o.id).order_by(OrderProject.sort_order)).all()
    pieces = sum(n or 1 for _, n in rows)
    old = {e.project_id: e for e in db.execute(select(ProjectExpense).where(ProjectExpense.order_id == o.id)).scalars().all()}
    due = piecework_due(o)
    left = due
    touched = {pid for pid in old}
    for i, (p, n) in enumerate(rows if due > 0 else []):
        amount = left if i == len(rows) - 1 else (due * (n or 1) / pieces).quantize(Decimal("0.01"))
        left -= amount
        e = old.pop(p.id, None) or ProjectExpense(user_id=o.user_id, project_id=p.id, order_id=o.id, name="", amount=0)
        e.name, e.amount, e.currency, e.archived = f"Сдельная оплата: {o.assignee}"[:200], amount, o.currency, False
        db.add(e)
        touched.add(p.id)
    for e in old.values():
        db.delete(e)
    db.flush()
    return [p for pid in touched if (p := db.get(Project, pid))]


def next_number(db: Session, user_id) -> int:
    # ponytail: max + 1 без блокировки, два одновременных заказа одной мастерской могут получить один номер
    return (db.execute(select(func.max(Order.number)).where(Order.user_id == user_id)).scalar() or 0) + 1


def refund_all(db: Session, o: Order) -> None:
    """Возврат при отмене уходит теми же способами, какими платили: иначе касса за день не сходится."""
    db.flush()
    by_method = db.execute(select(OrderPayment.method, func.sum(OrderPayment.amount)).where(
        OrderPayment.order_id == o.id).group_by(OrderPayment.method).order_by(OrderPayment.method)).all()
    for method, total in by_method:
        back = min(Decimal(total), Decimal(o.prepayment))
        if back > 0:
            add_payment(db, o, -back, method=method, note="Возврат при отмене")
    if o.prepayment:
        add_payment(db, o, -Decimal(o.prepayment), note="Возврат при отмене")


def backfill_payments(db: Session, user_id) -> None:
    """Старая копия данных без истории и номеров: предоплата становится одной записью, номера по порядку."""
    known = set(db.execute(select(OrderPayment.order_id).where(OrderPayment.user_id == user_id)).scalars().all())
    for o in db.execute(select(Order).where(
            Order.user_id == user_id, Order.number.is_(None)).order_by(Order.created_at)).scalars().all():
        o.number = next_number(db, user_id)
        db.flush()
    for o in db.execute(select(Order).where(Order.user_id == user_id, Order.prepayment > 0)).scalars().all():
        if o.id not in known:
            db.add(OrderPayment(user_id=user_id, order_id=o.id, amount=o.prepayment, paid_at=o.created_at or datetime.now(UTC)))


def sync_status(db: Session, o: Order) -> None:
    """Изделие уже шьют, значит и заказ в работе. Заказ в работе, значит и его единственное изделие."""
    if o.status == "in_work":
        linked = db.execute(select(Project).join(OrderProject, OrderProject.project_id == Project.id).where(
            OrderProject.order_id == o.id)).scalars().all()
        # Когда изделий несколько, неизвестно, за какое взялись
        if len(linked) == 1 and linked[0].status in ("idea", "planned", "waiting_materials"):
            linked[0].status = "in_progress"
        return
    if o.status not in ("new", "confirmed", "waiting_materials"):
        return
    if db.execute(select(Project.id).join(OrderProject, OrderProject.project_id == Project.id).where(
            OrderProject.order_id == o.id, Project.status == "in_progress").limit(1)).first():
        o.status = "in_work"
        o.version += 1


def sync_project_order(db: Session, project: Project) -> None:
    link = db.execute(select(OrderProject).where(OrderProject.project_id == project.id)).scalar_one_or_none()
    if link:
        db.flush()
        sync_status(db, db.get(Order, link.order_id))


def mark_started(db: Session, project: Project) -> None:
    """Пошёл таймер или расход: изделие и его заказ переходят в работу."""
    if project.status in ("idea", "planned", "waiting_materials", "paused"):
        project.status = "in_progress"
    if project.status == "in_progress":
        sync_project_order(db, project)


def _digits(text: str) -> str:
    digits = re.sub(r"\D", "", text or "")
    return "7" + digits[1:] if len(digits) == 11 and digits[0] == "8" else digits


def contact_matches(q: str, contact: str | None) -> bool:
    """Телефон находится по любым цифрам подряд, как бы его ни записали."""
    if q in (contact or "").lower():
        return True
    if re.search(r"[^\d\s()+-]", q):
        return False
    digits = _digits(q)
    return len(digits) >= 3 and digits in _digits(contact or "")
