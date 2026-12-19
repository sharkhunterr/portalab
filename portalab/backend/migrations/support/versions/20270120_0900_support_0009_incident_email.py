"""support — whether an incident is told by e-mail too

Declared by hand, the administrator chooses (off unless ticked); the members who chose e-mail for incidents
then get it. Incidents already there and those opened automatically keep e-mail (the earlier behaviour).

Revision ID: support_0009
Revises: support_0008
Create Date: 2026-12-19 16:30:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "support_0009"
down_revision: str | Sequence[str] | None = "support_0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "incidents",
        sa.Column("email", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        schema="support",
    )


def downgrade() -> None:
    op.drop_column("incidents", "email", schema="support")
