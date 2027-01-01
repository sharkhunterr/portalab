"""media — the rules of the server a measure cites (issue 684)

``media.measures.rules``: the rules chosen among the terms in force, as they were written that day.

Revision ID: media_0041
Revises: media_0040
Create Date: 2027-01-02 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "media_0041"
down_revision: str | Sequence[str] | None = "media_0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "measures",
        sa.Column("rules", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        schema="media",
    )


def downgrade() -> None:
    op.drop_column("measures", "rules", schema="media")
