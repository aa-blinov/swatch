"""mcp_tokens_and_oauth: tables for MCP API tokens and OAuth 2.1 DCR/PKCE flow

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2027-01-01 08:20:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e5f6a7b8c9d0"
down_revision: str | None = "d4e5f6a7b8c9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    insp = sa.inspect(op.get_bind())
    if not insp.has_table("mcp_oauth_clients"):
        op.create_table(
            "mcp_oauth_clients",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("client_id", sa.String(80), nullable=False, unique=True),
            sa.Column("client_name", sa.String(200), nullable=False, server_default=""),
            sa.Column("redirect_uris", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_mcp_oauth_clients_client_id", "mcp_oauth_clients", ["client_id"])

    if not insp.has_table("mcp_oauth_codes"):
        op.create_table(
            "mcp_oauth_codes",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("code_hash", sa.String(64), nullable=False, unique=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("client_id", sa.String(80), nullable=False),
            sa.Column("redirect_uri", sa.Text(), nullable=False),
            sa.Column("code_challenge", sa.String(128), nullable=False),
            sa.Column("resource", sa.Text(), nullable=False, server_default=""),
            sa.Column("scope", sa.String(120), nullable=False, server_default="swatch:all"),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_mcp_oauth_codes_user_id", "mcp_oauth_codes", ["user_id"])

    if not insp.has_table("mcp_tokens"):
        op.create_table(
            "mcp_tokens",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
            sa.Column("name", sa.String(120), nullable=False, server_default=""),
            sa.Column("kind", sa.String(16), nullable=False, server_default="personal"),
            sa.Column("client_id", sa.String(80), nullable=True),
            sa.Column("token_prefix", sa.String(16), nullable=False, server_default=""),
            sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
            sa.Column("refresh_token_hash", sa.String(64), nullable=True, unique=True),
            sa.Column("scope", sa.String(120), nullable=False, server_default="swatch:all"),
            sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_mcp_tokens_user_id", "mcp_tokens", ["user_id"])


def downgrade() -> None:
    insp = sa.inspect(op.get_bind())
    for tbl in ("mcp_tokens", "mcp_oauth_codes", "mcp_oauth_clients"):
        if insp.has_table(tbl):
            op.drop_table(tbl)
