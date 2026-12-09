"""observability — the portal's processes (issue 580)

``obs.processes``: every web and worker process of the portal as it last told it (who, since when, memory,
CPU, database pool, event loop), written by the processes every few seconds; transient (never restored).

Revision ID: observability_0003
Revises: observability_0002
Create Date: 2026-12-09 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "observability_0003"
down_revision: str | Sequence[str] | None = "observability_0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "processes",
        sa.Column("instance", sa.String(200), nullable=False),
        sa.Column("process", sa.String(32), nullable=False),
        sa.Column("version", sa.String(64), nullable=False),
        sa.Column("started_at", TZ, nullable=False),
        sa.Column("seen_at", TZ, nullable=False),
        sa.Column("facts", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.PrimaryKeyConstraint("instance", name="pk_processes"),
        schema="obs",
    )
    op.create_index("ix_processes_seen", "processes", ["seen_at"], schema="obs")


def downgrade() -> None:
    op.drop_index("ix_processes_seen", table_name="processes", schema="obs")
    op.drop_table("processes", schema="obs")
