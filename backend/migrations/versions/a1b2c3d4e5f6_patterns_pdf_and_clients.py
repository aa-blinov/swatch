"""patterns pdf_media_id and clients table

Revision ID: a1b2c3d4e5f6
Revises: f1a2b3c4d5e6
Create Date: 2026-12-30 07:25:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a1b2c3d4e5f6"
down_revision: str | None = "f1a2b3c4d5e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "clients",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("contact", sa.String(length=300), nullable=False),
        sa.Column("measurements", sa.JSON(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("archived", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name="fk_clients_user_id"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_clients_user_id"), "clients", ["user_id"], unique=False)

    with op.batch_alter_table("patterns") as batch_op:
        batch_op.add_column(sa.Column("pdf_media_id", sa.Uuid(), nullable=True))
        batch_op.create_foreign_key(
            "fk_patterns_pdf_media_id", "media_assets", ["pdf_media_id"], ["id"]
        )

    with op.batch_alter_table("orders") as batch_op:
        batch_op.add_column(sa.Column("client_id", sa.Uuid(), nullable=True))
        batch_op.create_foreign_key(
            "fk_orders_client_id", "clients", ["client_id"], ["id"]
        )
        batch_op.create_index(op.f("ix_orders_client_id"), ["client_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("orders") as batch_op:
        batch_op.drop_index(op.f("ix_orders_client_id"))
        batch_op.drop_constraint("fk_orders_client_id", type_="foreignkey")
        batch_op.drop_column("client_id")

    with op.batch_alter_table("patterns") as batch_op:
        batch_op.drop_constraint("fk_patterns_pdf_media_id", type_="foreignkey")
        batch_op.drop_column("pdf_media_id")

    op.drop_index(op.f("ix_clients_user_id"), table_name="clients")
    op.drop_table("clients")
