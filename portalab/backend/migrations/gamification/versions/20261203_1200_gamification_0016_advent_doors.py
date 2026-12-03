"""gamification — the Advent calendar's doors: ``advent_doors`` (issue 524)

One door per member, year and day of December (economy time zone): what it held and what it gave.

Revision ID: gamification_0016
Revises: gamification_0015
Create Date: 2026-12-03 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "gamification_0016"
down_revision: str | Sequence[str] | None = "gamification_0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "advent_doors",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("day", sa.Integer(), nullable=False),
        sa.Column("gift", sa.String(48), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("delta", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("product", sa.String(96), nullable=True),
        sa.Column("given", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("opened_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_advent_doors"),
        sa.UniqueConstraint("user_id", "year", "day", name="uq_advent_doors_user_year_day"),
        sa.CheckConstraint("day BETWEEN 1 AND 25", name="ck_advent_doors_day"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["identity.users.id"], name="fk_advent_doors_user", ondelete="CASCADE"
        ),
        schema="gamification",
    )


def downgrade() -> None:
    op.drop_table("advent_doors", schema="gamification")
