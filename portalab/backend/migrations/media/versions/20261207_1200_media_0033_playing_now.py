"""media — what plays in the portal now: live TV sittings and the books' last state (issue 558)

``media.live_sittings``: a member watching a live TV channel with the portal's player (the media server does
not list those streams among its sessions), opened when the channel is tuned, ended when it stops.
``media.book_positions.state``: what the reader or the audiobook player last said (playing, paused…).

Revision ID: media_0033
Revises: media_0032
Create Date: 2026-12-07 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "media_0033"
down_revision: str | Sequence[str] | None = "media_0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "live_sittings",
        sa.Column("session", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("channel", sa.String(length=200), nullable=False),
        sa.Column("state", sa.String(length=12), nullable=False),
        sa.Column("started_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
        sa.Column("ended_at", TZ, nullable=True),
        sa.PrimaryKeyConstraint("session", name="pk_live_sittings"),
        schema="media",
    )
    op.create_index(
        "ix_live_sittings_open",
        "live_sittings",
        ["updated_at"],
        schema="media",
        postgresql_where=sa.text("ended_at IS NULL"),
    )
    op.add_column("book_positions", sa.Column("state", sa.String(length=12), nullable=True), schema="media")


def downgrade() -> None:
    op.drop_column("book_positions", "state", schema="media")
    op.drop_index("ix_live_sittings_open", table_name="live_sittings", schema="media")
    op.drop_table("live_sittings", schema="media")
