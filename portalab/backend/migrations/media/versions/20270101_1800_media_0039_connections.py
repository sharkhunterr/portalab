"""media — from where the plays are watched, and with which devices (issue 682)

``media.play_origins``: the network of each play and a keyed fingerprint of its address (never the address);
``media.address_places``: the city of each fingerprint; ``media.origin_cursors``: how far the plays already
ingested were read again; ``media.device_verdicts``: « it was me » or not; ``media.watch_settled``: the alerts
an administrator found harmless.

Revision ID: media_0039
Revises: media_0038
Create Date: 2027-01-01 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "media_0039"
down_revision: str | Sequence[str] | None = "media_0038"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

AT = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "play_origins",
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("ref", sa.String(200), nullable=False),
        sa.Column("network", sa.String(8), nullable=False),
        sa.Column("spot", sa.String(32)),
        sa.Column("at", AT, nullable=False),
        sa.CheckConstraint(
            "network IN ('local', 'remote', 'relay', 'portal')", name="ck_play_origins_network"
        ),
        sa.PrimaryKeyConstraint("service_id", "ref", name="pk_play_origins"),
        schema="media",
    )
    op.create_index("ix_play_origins_spot", "play_origins", ["spot"], schema="media")
    op.create_table(
        "address_places",
        sa.Column("spot", sa.String(32), nullable=False),
        sa.Column("city", sa.String(80)),
        sa.Column("region", sa.String(80)),
        sa.Column("country", sa.String(80)),
        sa.Column("code", sa.String(2)),
        sa.Column("latitude", sa.Float()),
        sa.Column("longitude", sa.Float()),
        sa.Column("placed_at", AT, nullable=False),
        sa.PrimaryKeyConstraint("spot", name="pk_address_places"),
        schema="media",
    )
    op.create_table(
        "origin_cursors",
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("cursor", sa.String(200)),
        sa.Column("done_at", AT),
        sa.PrimaryKeyConstraint("service_id", name="pk_origin_cursors"),
        schema="media",
    )
    op.create_table(
        "device_verdicts",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("device", sa.String(32), nullable=False),
        sa.Column("verdict", sa.String(8), nullable=False),
        sa.Column("at", AT, nullable=False),
        sa.CheckConstraint("verdict IN ('mine', 'not_mine')", name="ck_device_verdicts_verdict"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["identity.users.id"], name="fk_device_verdicts_user_id_users", ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id", "device", name="pk_device_verdicts"),
        schema="media",
    )
    op.create_table(
        "watch_settled",
        sa.Column("key", sa.String(160), nullable=False),
        sa.Column("settled_by", sa.Uuid()),
        sa.Column("at", AT, nullable=False),
        sa.ForeignKeyConstraint(
            ["settled_by"],
            ["identity.users.id"],
            name="fk_watch_settled_settled_by_users",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("key", name="pk_watch_settled"),
        schema="media",
    )


def downgrade() -> None:
    for table in ("watch_settled", "device_verdicts", "origin_cursors", "address_places", "play_origins"):
        op.drop_table(table, schema="media")
