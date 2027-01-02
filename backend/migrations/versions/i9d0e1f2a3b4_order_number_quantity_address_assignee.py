"""order number, quantity, address and assignee

Revision ID: i9d0e1f2a3b4
Revises: h8c9d0e1f2a3
Create Date: 2027-01-02 12:00:00.000000
"""
from collections import defaultdict
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "i9d0e1f2a3b4"
down_revision: str | None = "h8c9d0e1f2a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # server_default: во время выкатки прежний контейнер ещё пишет заказы без этих полей
    op.add_column("orders", sa.Column("number", sa.Integer(), nullable=True))
    op.add_column("orders", sa.Column("quantity", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("orders", sa.Column("address", sa.String(300), nullable=False, server_default=""))
    op.add_column("orders", sa.Column("assignee", sa.String(120), nullable=False, server_default=""))
    orders = sa.table("orders", sa.column("id", sa.Uuid()), sa.column("user_id", sa.Uuid()),
                      sa.column("number", sa.Integer()), sa.column("created_at", sa.DateTime(timezone=True)))
    conn = op.get_bind()
    last: dict = defaultdict(int)
    for r in conn.execute(sa.select(orders.c.id, orders.c.user_id).order_by(orders.c.created_at)).all():
        last[r.user_id] += 1
        conn.execute(orders.update().where(orders.c.id == r.id).values(number=last[r.user_id]))


def downgrade() -> None:
    for name in ("assignee", "address", "quantity", "number"):
        op.drop_column("orders", name)
