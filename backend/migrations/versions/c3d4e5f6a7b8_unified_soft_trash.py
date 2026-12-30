"""unified soft trash: archived / archived_at columns and indexes

Revision ID: c3d4e5f6a7b8
Revises: b2c3d4e5f6a7
Create Date: 2026-12-30 11:00:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c3d4e5f6a7b8"
down_revision: str | None = "b2c3d4e5f6a7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ADD_BOTH = (
    "media_assets",
    "project_expenses",
    "collection_items",
    "journal_entries",
    "shopping_items",
)

ADD_ARCHIVED_AT = (
    "categories",
    "storage_locations",
    "materials",
    "projects",
    "work_stages",
    "collections",
    "patterns",
    "clients",
    "orders",
)

INDEXES = (
    "CREATE INDEX IF NOT EXISTS idx_ma_user_archived ON media_assets (user_id, archived)",
    "CREATE INDEX IF NOT EXISTS idx_ci_col_archived ON collection_items (collection_id, archived)",
    "CREATE INDEX IF NOT EXISTS idx_pe_proj_archived ON project_expenses (project_id, archived)",
)


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    existing_tables = set(inspector.get_table_names())

    for table in ADD_BOTH:
        if table not in existing_tables:
            continue
        cols = {c["name"] for c in inspector.get_columns(table)}
        if "archived" not in cols:
            op.add_column(
                table,
                sa.Column("archived", sa.Boolean(), nullable=False, server_default=sa.false()),
            )
        if "archived_at" not in cols:
            op.add_column(
                table,
                sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
            )

    for table in ADD_ARCHIVED_AT:
        if table not in existing_tables:
            continue
        cols = {c["name"] for c in inspector.get_columns(table)}
        if "archived_at" not in cols:
            op.add_column(
                table,
                sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
            )

    for ddl in INDEXES:
        conn.execute(sa.text(ddl))


def downgrade() -> None:
    conn = op.get_bind()
    for idx in ("idx_ma_user_archived", "idx_ci_col_archived", "idx_pe_proj_archived"):
        conn.execute(sa.text(f"DROP INDEX IF EXISTS {idx}"))
    inspector = sa.inspect(conn)
    existing_tables = set(inspector.get_table_names())
    for table in ADD_BOTH:
        if table not in existing_tables:
            continue
        cols = {c["name"] for c in inspector.get_columns(table)}
        if "archived_at" in cols:
            op.drop_column(table, "archived_at")
        if "archived" in cols:
            op.drop_column(table, "archived")
    for table in ADD_ARCHIVED_AT:
        if table not in existing_tables:
            continue
        cols = {c["name"] for c in inspector.get_columns(table)}
        if "archived_at" in cols:
            op.drop_column(table, "archived_at")
