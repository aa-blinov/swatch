"""pinterest oauth v5 tables

Revision ID: f1a2b3c4d5e6
Revises: e4f8a1c2d3b4
Create Date: 2026-12-30 03:45:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f1a2b3c4d5e6"
down_revision: str | None = "e4f8a1c2d3b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "pinterest_connections",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("pinterest_username", sa.String(length=120), nullable=False),
        sa.Column("pinterest_account_type", sa.String(length=40), nullable=False),
        sa.Column("access_token", sa.Text(), nullable=False),
        sa.Column("refresh_token", sa.Text(), nullable=False),
        sa.Column("token_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("refresh_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("scopes", sa.String(length=300), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id"),
    )

    op.create_table(
        "pinterest_oauth_states",
        sa.Column("state", sa.String(length=128), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("return_to", sa.String(length=255), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("state"),
    )
    op.create_index(
        op.f("ix_pinterest_oauth_states_user_id"),
        "pinterest_oauth_states",
        ["user_id"],
        unique=False,
    )

    op.create_table(
        "pinterest_board_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("board_id", sa.String(length=128), nullable=False),
        sa.Column("board_name", sa.String(length=200), nullable=False),
        sa.Column("board_privacy", sa.String(length=32), nullable=False),
        sa.Column("board_url", sa.String(length=500), nullable=False),
        sa.Column("collection_id", sa.Uuid(), nullable=False),
        sa.Column("auto_sync", sa.Boolean(), nullable=False),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_sync_count", sa.Integer(), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["collection_id"], ["collections.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("user_id", "board_id", name="uq_pinterest_user_board"),
    )
    op.create_index(
        op.f("ix_pinterest_board_links_user_id"),
        "pinterest_board_links",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_pinterest_board_links_collection_id"),
        "pinterest_board_links",
        ["collection_id"],
        unique=False,
    )

    op.create_table(
        "pinterest_synced_pins",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("link_id", sa.Uuid(), nullable=False),
        sa.Column("pin_id", sa.String(length=128), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["link_id"], ["pinterest_board_links.id"]),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("link_id", "pin_id", name="uq_pinterest_link_pin"),
    )
    op.create_index(
        op.f("ix_pinterest_synced_pins_user_id"),
        "pinterest_synced_pins",
        ["user_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_pinterest_synced_pins_link_id"),
        "pinterest_synced_pins",
        ["link_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_pinterest_synced_pins_link_id"), table_name="pinterest_synced_pins")
    op.drop_index(op.f("ix_pinterest_synced_pins_user_id"), table_name="pinterest_synced_pins")
    op.drop_table("pinterest_synced_pins")
    op.drop_index(op.f("ix_pinterest_board_links_collection_id"), table_name="pinterest_board_links")
    op.drop_index(op.f("ix_pinterest_board_links_user_id"), table_name="pinterest_board_links")
    op.drop_table("pinterest_board_links")
    op.drop_index(op.f("ix_pinterest_oauth_states_user_id"), table_name="pinterest_oauth_states")
    op.drop_table("pinterest_oauth_states")
    op.drop_table("pinterest_connections")
