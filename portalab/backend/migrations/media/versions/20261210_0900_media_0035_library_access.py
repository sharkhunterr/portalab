"""media — each member's own access to a library (issue 586)

``media.library_access``: a member signs in to Grimmory once as themselves; the portal keeps only the tokens
Grimmory gives back (encrypted by the portal's secret box, never the password) and reads and writes their
reading position and sessions as them. ``failures`` / ``blocked_until`` throttle wrong passwords;
``sessions_at`` is how far their own sessions were read.

Revision ID: media_0035
Revises: media_0034
Create Date: 2026-12-10 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "media_0035"
down_revision: str | Sequence[str] | None = "media_0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "library_access",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("state", sa.String(8), nullable=False),
        sa.Column("account", sa.String(200), nullable=True),
        sa.Column("username", sa.String(128), nullable=True),
        sa.Column("access_token", sa.String(8192), nullable=True),
        sa.Column("access_expires_at", TZ, nullable=True),
        sa.Column("refresh_token", sa.String(8192), nullable=True),
        sa.Column("failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("blocked_until", TZ, nullable=True),
        sa.Column("sessions_at", TZ, nullable=True),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
        sa.CheckConstraint("state IN ('none', 'linked', 'expired')", name=op.f("ck_library_access_state")),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["identity.users.id"],
            name=op.f("fk_library_access_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", "service_id", name=op.f("pk_library_access")),
        schema="media",
    )


def downgrade() -> None:
    op.drop_table("library_access", schema="media")
