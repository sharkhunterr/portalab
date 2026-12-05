"""identity schema — when a session last proved who holds it (issue 280: the sensitive actions ask again),
and its own inactivity limit (the Admin's is shorter)

Revision ID: identity_0007
Revises: identity_0006
Create Date: 2026-12-05 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "identity_0007"
down_revision: str | Sequence[str] | None = "identity_0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "sessions", sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True), schema="identity"
    )
    op.add_column("sessions", sa.Column("idle_minutes", sa.Integer(), nullable=True), schema="identity")


def downgrade() -> None:
    op.drop_column("sessions", "idle_minutes", schema="identity")
    op.drop_column("sessions", "confirmed_at", schema="identity")
