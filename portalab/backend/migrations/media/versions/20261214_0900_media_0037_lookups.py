"""media — the metadata services' answers, kept (issue 625)

``media.lookups``: what a metadata service told (a saga's films, a book series, a person, a title's
extras…), kept so a restart loses nothing and a page waits for no service; how it was asked, so the worker
can ask it again; when a page last showed it, so a daily sweep drops the answers nobody opens any more.
The administrator chooses how they are kept (``media.metadataCache.mode``).

Revision ID: media_0037
Revises: media_0036
Create Date: 2026-12-14 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "media_0037"
down_revision: str | Sequence[str] | None = "media_0036"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "lookups",
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("service", sa.String(length=64), nullable=False),
        sa.Column("args", postgresql.JSONB(), nullable=False),
        sa.Column("answer", postgresql.JSONB(), nullable=True),
        sa.Column("told", sa.Boolean(), nullable=False),
        sa.Column("asked_at", TZ, nullable=False),
        sa.Column("seen_at", TZ, nullable=False),
        sa.PrimaryKeyConstraint("key", name="pk_lookups"),
        schema="media",
    )
    op.create_index("ix_lookups_seen", "lookups", ["seen_at"], schema="media")
    op.create_index("ix_lookups_asked", "lookups", ["asked_at"], schema="media")


def downgrade() -> None:
    op.drop_index("ix_lookups_asked", table_name="lookups", schema="media")
    op.drop_index("ix_lookups_seen", table_name="lookups", schema="media")
    op.drop_table("lookups", schema="media")
