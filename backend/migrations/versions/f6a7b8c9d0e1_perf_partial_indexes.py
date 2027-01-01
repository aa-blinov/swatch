"""perf partial indexes and duplicate index cleanup

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2027-01-01 11:45:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e1"
down_revision: str | None = "e5f6a7b8c9d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CREATE_INDEXES = (
    # Составные индексы, ранее создававшиеся только в lifespan
    "CREATE INDEX IF NOT EXISTS idx_sm_user_mat_type ON stock_movements (user_id, material_id, type)",
    "CREATE INDEX IF NOT EXISTS idx_sm_user_mat_batch ON stock_movements (user_id, material_id, batch_id)",
    "CREATE INDEX IF NOT EXISTS idx_ws_user_proj ON work_sessions (user_id, project_id)",
    "CREATE INDEX IF NOT EXISTS idx_ma_owner ON media_assets (user_id, owner_type, owner_id)",
    "CREATE INDEX IF NOT EXISTS idx_op_user_proj ON order_projects (user_id, project_id)",
    "CREATE INDEX IF NOT EXISTS idx_pm_user_proj ON project_materials (user_id, project_id)",
    "CREATE INDEX IF NOT EXISTS idx_mc_user_proj ON material_consumptions (user_id, project_id)",
    "CREATE INDEX IF NOT EXISTS idx_ci_user_col ON collection_items (user_id, collection_id, sort_order)",
    # Частичные индексы и сортировки под реальные запросы
    "CREATE INDEX IF NOT EXISTS idx_sr_user_mat_active ON stock_reservations (user_id, material_id) WHERE status = 'active'",
    "CREATE INDEX IF NOT EXISTS idx_sr_user_proj_active ON stock_reservations (user_id, project_id) WHERE status = 'active'",
    "CREATE INDEX IF NOT EXISTS idx_mat_user_active ON materials (user_id, created_at DESC) WHERE NOT archived",
    "CREATE INDEX IF NOT EXISTS idx_proj_user_active ON projects (user_id, status, created_at DESC) WHERE NOT archived",
    "CREATE INDEX IF NOT EXISTS idx_orders_user_active ON orders (user_id, status, deadline) WHERE NOT archived",
    "CREATE INDEX IF NOT EXISTS idx_ci_feed_active ON collection_items (user_id, collection_id, sort_order) WHERE NOT archived AND kind = 'media'",
    "CREATE INDEX IF NOT EXISTS idx_sm_user_created_desc ON stock_movements (user_id, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_ws_user_active ON work_sessions (user_id) WHERE status IN ('running', 'paused')",
    "CREATE INDEX IF NOT EXISTS idx_shop_user_needed ON shopping_items (user_id) WHERE NOT archived AND status != 'purchased'",
)

DROP_REDUNDANT = (
    "ix_mcp_oauth_clients_client_id",
    "ix_order_projects_order_id",
    "idx_sm_user_created",
    "idx_sr_user_mat_status",
    "idx_sr_user_proj_status",
    "idx_mat_user_arch",
    "idx_proj_user_arch",
    "idx_orders_user_arch",
    "idx_ws_user_status",
)

NEW_PARTIAL_INDEXES = (
    "idx_sr_user_mat_active",
    "idx_sr_user_proj_active",
    "idx_mat_user_active",
    "idx_proj_user_active",
    "idx_orders_user_active",
    "idx_ci_feed_active",
    "idx_sm_user_created_desc",
    "idx_ws_user_active",
    "idx_shop_user_needed",
)


def upgrade() -> None:
    conn = op.get_bind()
    for ddl in CREATE_INDEXES:
        conn.execute(sa.text(ddl))
    for name in DROP_REDUNDANT:
        conn.execute(sa.text(f"DROP INDEX IF EXISTS {name}"))


def downgrade() -> None:
    conn = op.get_bind()
    for name in NEW_PARTIAL_INDEXES:
        conn.execute(sa.text(f"DROP INDEX IF EXISTS {name}"))
    conn.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_order_projects_order_id ON order_projects (order_id)"))
    conn.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_mcp_oauth_clients_client_id ON mcp_oauth_clients (client_id)"))
