"""staff logins, item prices, window sizes, piecework, requisites and markup

Revision ID: j0e1f2a3b4c5
Revises: i9d0e1f2a3b4
Create Date: 2027-01-02 18:00:00.000000
"""
from collections import defaultdict
from collections.abc import Sequence
from decimal import Decimal

import sqlalchemy as sa
from alembic import op

revision: str = "j0e1f2a3b4c5"
down_revision: str | None = "i9d0e1f2a3b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MONEY = sa.Numeric(18, 4)
# server_default: во время выкатки прежний контейнер ещё пишет строки без этих полей
COLUMNS = {
    "users": [sa.Column("owner_id", sa.Uuid(), nullable=True)],
    "user_settings": [sa.Column("requisites", sa.Text(), nullable=False, server_default=""),
                      sa.Column("markup", MONEY, nullable=True)],
    "projects": [sa.Column("markup", MONEY, nullable=True)],
    "project_expenses": [sa.Column("order_id", sa.Uuid(), nullable=True)],
    "orders": [sa.Column("windows", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
               sa.Column("price_log", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
               sa.Column("assignee_rate", MONEY, nullable=True),
               sa.Column("assignee_paid", MONEY, nullable=False, server_default="0"),
               sa.Column("assignee_payouts", sa.JSON(), nullable=False, server_default=sa.text("'[]'"))],
    "order_projects": [sa.Column("price", MONEY, nullable=True), sa.Column("quantity", sa.Integer(), nullable=True)],
    "clients": [sa.Column("requisites", sa.Text(), nullable=False, server_default="")],
    "order_payments": [sa.Column("author", sa.String(120), nullable=False, server_default="")],
}


def fix_finished_plan_prices(conn) -> int:
    """Завершённые изделия, где весь план оценён по одной партии, а ткань ушла из нескольких с разной ценой.

    Цена в плане совпадает с ценой партии, значит её поставил склад, а не человек: берём среднюю по списанному.
    """
    def table(name, *cols):
        return sa.table(name, *(sa.column(c, sa.Uuid()) for c in cols if c.endswith("id")),
                        *(sa.column(c, MONEY) for c in cols if not c.endswith("id") and c != "status"),
                        *(sa.column(c, sa.String()) for c in cols if c == "status"))
    pm = table("project_materials", "id", "project_id", "material_id", "batch_id", "planned_unit_cost")
    projects = table("projects", "id", "status")
    spent = table("material_consumptions", "project_id", "material_id", "batch_id", "actual_qty", "unit_cost_snapshot")
    used, rows_per = defaultdict(list), defaultdict(int)
    for r in conn.execute(sa.select(spent)).all():
        used[(r.project_id, r.material_id)].append(r)
    plan = conn.execute(sa.select(pm).join(projects, projects.c.id == pm.c.project_id).where(
        projects.c.status == "completed", pm.c.material_id.is_not(None))).all()
    for r in plan:
        rows_per[(r.project_id, r.material_id)] += 1
    fixed = 0
    for r in plan:
        key = (r.project_id, r.material_id)
        parts = [(Decimal(x.actual_qty or 0), x.unit_cost_snapshot) for x in used[key]]
        if r.batch_id or r.planned_unit_cost is None or rows_per[key] != 1 or any(c is None for _, c in parts):
            continue
        costs = {Decimal(c) for _, c in parts}
        total = sum(q for q, _ in parts)
        if len(costs) < 2 or total <= 0 or Decimal(r.planned_unit_cost) not in costs:
            continue
        average = (sum(q * Decimal(c) for q, c in parts) / total).quantize(Decimal("0.0001"))
        conn.execute(pm.update().where(pm.c.id == r.id).values(planned_unit_cost=average))
        fixed += 1
    return fixed


def upgrade() -> None:
    for table, columns in COLUMNS.items():
        for column in columns:
            op.add_column(table, column)
    op.create_index("ix_users_owner_id", "users", ["owner_id"])
    op.create_index("ix_project_expenses_order_id", "project_expenses", ["order_id"])
    fix_finished_plan_prices(op.get_bind())


def downgrade() -> None:
    op.drop_index("ix_project_expenses_order_id", "project_expenses")
    op.drop_index("ix_users_owner_id", "users")
    for table, columns in reversed(COLUMNS.items()):
        for column in reversed(columns):
            op.drop_column(table, column.name)
