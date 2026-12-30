"""clean up broken /pin/e1_ Pinterest items and reset board sync for fresh import

Revision ID: b2c3d4e5f6a7
Revises: a1b2c3d4e5f6
Create Date: 2026-12-30 08:20:00.000000
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b2c3d4e5f6a7"
down_revision: str | None = "a1b2c3d4e5f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    conn = op.get_bind()
    rows = conn.execute(
        sa.text(
            """
            SELECT ci.id, ci.collection_id, ci.media_id, u.username
            FROM collection_items ci
            JOIN users u ON u.id = ci.user_id
            WHERE ci.kind = 'media' AND lower(ci.url) LIKE '%/pin/e1_%'
            """
        )
    ).fetchall()
    if not rows:
        return

    usernames = {str(r[3]) for r in rows if r[3] is not None}
    col_ids = list({r[1] for r in rows if r[1] is not None})

    for row in rows:
        item_id, col_id, media_id, _ = row
        if media_id is not None and col_id is not None:
            conn.execute(
                sa.text(
                    "UPDATE collections SET cover_media_id = NULL "
                    "WHERE id = :cid AND cover_media_id = :mid"
                ),
                {"cid": col_id, "mid": media_id},
            )
        conn.execute(
            sa.text("DELETE FROM collection_items WHERE id = :id"),
            {"id": item_id},
        )

    reset_links = set()
    for col_id in col_ids:
        link_rows = conn.execute(
            sa.text("SELECT id FROM pinterest_board_links WHERE collection_id = :cid"),
            {"cid": col_id},
        ).fetchall()
        for (link_id,) in link_rows:
            pin_rows = conn.execute(
                sa.text("SELECT id, pin_id FROM pinterest_synced_pins WHERE link_id = :lid"),
                {"lid": link_id},
            ).fetchall()
            for sp_id, pin_id in pin_rows:
                if not str(pin_id).isdigit():
                    conn.execute(
                        sa.text("DELETE FROM pinterest_synced_pins WHERE id = :id"),
                        {"id": sp_id},
                    )
            conn.execute(
                sa.text(
                    "UPDATE pinterest_board_links "
                    "SET last_synced_at = NULL, last_sync_count = 0, last_error = '' "
                    "WHERE id = :lid"
                ),
                {"lid": link_id},
            )
            reset_links.add(link_id)

    print(
        f"[migration b2c3d4e5f6a7] Cleaned {len(rows)} broken e1_ Pinterest items "
        f"for users={sorted(usernames)}, reset {len(reset_links)} board link(s) "
        f"for fresh background sync"
    )


def downgrade() -> None:
    pass
