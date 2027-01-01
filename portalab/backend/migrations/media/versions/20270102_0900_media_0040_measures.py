"""media — the administrators' measures towards a member (issue 684)

``media.measures``: warnings, restrictions and bans; ``media.access_cuts``: the service accounts closed by them
and what giving them back needs; ``media.quota_holds``: the request limits a measure lowers, as they were.

Revision ID: media_0040
Revises: media_0039
Create Date: 2027-01-02 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "media_0040"
down_revision: str | Sequence[str] | None = "media_0039"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

AT = sa.DateTime(timezone=True)
JSON = postgresql.JSONB(astext_type=sa.Text())


def upgrade() -> None:
    op.create_table(
        "measures",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(12), nullable=False),
        sa.Column("rule", sa.String(200)),
        sa.Column("message", sa.String(2000), nullable=False),
        sa.Column("features", JSON, nullable=False),
        sa.Column("services", JSON, nullable=False),
        sa.Column("quota", JSON),
        sa.Column("channels", JSON, nullable=False),
        sa.Column("emailed", sa.Boolean()),
        sa.Column("created_at", AT, nullable=False),
        sa.Column("created_by", sa.Uuid()),
        sa.Column("ends_at", AT),
        sa.Column("read_at", AT),
        sa.Column("lifted_at", AT),
        sa.Column("lifted_by", sa.Uuid()),
        sa.Column("deleting", sa.Boolean(), nullable=False),
        sa.CheckConstraint("kind IN ('warning', 'restriction', 'ban')", name="ck_measures_kind"),
        sa.PrimaryKeyConstraint("id", name="pk_measures"),
        schema="media",
    )
    op.create_index("ix_measures_user_id", "measures", ["user_id", "created_at"], schema="media")
    op.create_table(
        "access_cuts",
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("account", sa.String(200), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("locked", sa.Boolean(), nullable=False),
        sa.Column("needs_password", sa.Boolean(), nullable=False),
        sa.Column("before", JSON, nullable=False),
        sa.Column("error", sa.String(40)),
        sa.Column("updated_at", AT, nullable=False),
        sa.CheckConstraint(
            "state IN ('cutting', 'cut', 'restoring', 'restored', 'deleted')", name="ck_access_cuts_state"
        ),
        sa.PrimaryKeyConstraint("service_id", "account", name="pk_access_cuts"),
        schema="media",
    )
    op.create_index("ix_access_cuts_user_id", "access_cuts", ["user_id"], schema="media")
    op.create_table(
        "quota_holds",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("account", sa.String(200), nullable=False),
        sa.Column("before", JSON, nullable=False),
        sa.Column("applied", JSON),
        sa.Column("error", sa.String(40)),
        sa.PrimaryKeyConstraint("user_id", name="pk_quota_holds"),
        schema="media",
    )


def downgrade() -> None:
    op.drop_table("quota_holds", schema="media")
    op.drop_table("access_cuts", schema="media")
    op.drop_table("measures", schema="media")
