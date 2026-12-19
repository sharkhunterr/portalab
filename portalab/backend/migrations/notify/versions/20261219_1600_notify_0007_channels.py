"""notify — the sender's limit on a communication's channels

An incident declared without e-mail reaches members in the portal only, whatever their e-mail preference;
``channels`` keeps the channels the sender allowed (``NULL``: every channel the member's preferences allow).

Revision ID: notify_0007
Revises: notify_0006
Create Date: 2026-12-19 16:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "notify_0007"
down_revision: str | Sequence[str] | None = "notify_0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("communications", sa.Column("channels", postgresql.JSONB(), nullable=True), schema="notify")


def downgrade() -> None:
    op.drop_column("communications", "channels", schema="notify")
