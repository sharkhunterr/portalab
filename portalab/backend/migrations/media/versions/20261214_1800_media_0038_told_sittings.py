"""media — the portal's sittings told to their library (issue 626)

``media.activity.told_at``: when a sitting in the portal's reader or player was written to its library
(Grimmory) as a session of the member's — so another portal reading that library's sessions sees it. The
sittings already there are told too (none has a date yet).

Revision ID: media_0038
Revises: media_0037
Create Date: 2026-12-14 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "media_0038"
down_revision: str | Sequence[str] | None = "media_0037"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("activity", sa.Column("told_at", sa.DateTime(timezone=True)), schema="media")
    op.create_index(
        "ix_activity_untold",
        "activity",
        ["user_id", "service_id"],
        schema="media",
        postgresql_where=sa.text("told_at IS NULL AND ref LIKE 'portal:%'"),
    )


def downgrade() -> None:
    op.drop_index("ix_activity_untold", table_name="activity", schema="media")
    op.drop_column("activity", "told_at", schema="media")
