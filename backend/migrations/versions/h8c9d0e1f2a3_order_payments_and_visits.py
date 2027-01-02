"""order payments history and order visits (fittings)

Revision ID: h8c9d0e1f2a3
Revises: g7b8c9d0e1f2
Create Date: 2027-01-02 09:00:00.000000
"""
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision: str = "h8c9d0e1f2a3"
down_revision: str | None = "g7b8c9d0e1f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "order_payments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("order_id", sa.Uuid(), sa.ForeignKey("orders.id"), nullable=False),
        sa.Column("amount", sa.Numeric(18, 4), nullable=False),
        sa.Column("method", sa.String(16), nullable=False),
        sa.Column("note", sa.String(300), nullable=False),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_order_payments_user_id", "order_payments", ["user_id"])
    op.create_index("ix_order_payments_order_id", "order_payments", ["order_id"])
    op.create_table(
        "order_visits",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("order_id", sa.Uuid(), sa.ForeignKey("orders.id"), nullable=False),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("done", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_order_visits_user_id", "order_visits", ["user_id"])
    op.create_index("ix_order_visits_order_id", "order_visits", ["order_id"])

    # Прежние предоплаты становятся первой записью истории: точной даты нет, берём дату заказа
    orders = sa.table("orders", sa.column("id", sa.Uuid()), sa.column("user_id", sa.Uuid()),
                      sa.column("prepayment", sa.Numeric(18, 4)),
                      sa.column("created_at", sa.DateTime(timezone=True)))
    payments = sa.table("order_payments", *[
        sa.column(n, t) for n, t in (
            ("id", sa.Uuid()), ("user_id", sa.Uuid()), ("order_id", sa.Uuid()),
            ("amount", sa.Numeric(18, 4)), ("method", sa.String()), ("note", sa.String()),
            ("paid_at", sa.DateTime(timezone=True)), ("created_at", sa.DateTime(timezone=True)))])
    rows = op.get_bind().execute(sa.select(orders).where(orders.c.prepayment > 0)).all()
    now = datetime.now(UTC)
    if rows:
        op.bulk_insert(payments, [{
            "id": uuid.uuid4(), "user_id": r.user_id, "order_id": r.id, "amount": r.prepayment,
            "method": "", "note": "", "paid_at": r.created_at or now, "created_at": r.created_at or now,
        } for r in rows])


def downgrade() -> None:
    op.drop_table("order_visits")
    op.drop_table("order_payments")
