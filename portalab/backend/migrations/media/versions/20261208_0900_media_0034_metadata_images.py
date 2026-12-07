"""media — which stored picture is a metadata provider's image (issue 571)

``media.metadata_images``: a TMDB or fanart.tv picture at a size, and the blob holding it — the link lived in
memory only, so after a restart every picture was fetched and stored again and the stored ones were never
read nor removed. ``used_at`` lets a daily sweep forget the pictures unused for two months, with their files.

Revision ID: media_0034
Revises: media_0033
Create Date: 2026-12-08 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "media_0034"
down_revision: str | Sequence[str] | None = "media_0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "metadata_images",
        sa.Column("ref", sa.String(length=500), nullable=False),
        sa.Column("size", sa.String(length=32), nullable=False),
        sa.Column("blob_key", sa.String(length=120), nullable=False),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("used_at", TZ, nullable=False),
        sa.PrimaryKeyConstraint("ref", "size", name="pk_metadata_images"),
        schema="media",
    )
    op.create_index("ix_metadata_images_used", "metadata_images", ["used_at"], schema="media")


def downgrade() -> None:
    op.drop_index("ix_metadata_images_used", table_name="metadata_images", schema="media")
    op.drop_table("metadata_images", schema="media")
