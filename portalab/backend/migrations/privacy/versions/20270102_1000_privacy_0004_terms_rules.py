"""privacy — the rules of the server, part of each version of the terms (issue 684)

``terms_versions.rules``: what members are asked to respect, one by one, in order — shown in the terms, and
chosen by an administrator who warns, restricts or bans someone.

Revision ID: privacy_0004
Revises: privacy_0003
Create Date: 2027-01-02 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "privacy_0004"
down_revision: str | Sequence[str] | None = "privacy_0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "terms_versions",
        sa.Column("rules", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        schema="privacy",
    )


def downgrade() -> None:
    op.drop_column("terms_versions", "rules", schema="privacy")
