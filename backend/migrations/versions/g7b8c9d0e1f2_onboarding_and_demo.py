"""add onboarding_done, work_mode, and demo_ids to user_settings

Revision ID: g7b8c9d0e1f2
Revises: f6a7b8c9d0e1
Create Date: 2027-01-01 12:45:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "g7b8c9d0e1f2"
down_revision: str | None = "f6a7b8c9d0e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "user_settings",
        sa.Column("onboarding_done", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "user_settings",
        sa.Column("work_mode", sa.String(length=16), nullable=False, server_default="both"),
    )
    op.add_column(
        "user_settings",
        sa.Column("demo_ids", sa.JSON(), nullable=True),
    )
    # Существующие аккаунты уже работают в приложении — не прерываем их мастером знакомства
    op.execute("UPDATE user_settings SET onboarding_done = TRUE")


def downgrade() -> None:
    op.drop_column("user_settings", "demo_ids")
    op.drop_column("user_settings", "work_mode")
    op.drop_column("user_settings", "onboarding_done")
