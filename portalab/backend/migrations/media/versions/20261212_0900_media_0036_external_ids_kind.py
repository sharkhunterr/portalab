"""media — an external id belongs to a kind of title (#612)

TMDB and TVDB number films, series, seasons and episodes separately: 607 is both the film *Men in Black*
and the series *The Powerpuff Girls*. An id is now keyed by its scheme, its value **and** the kind of title
it names, so a film and a series sharing a number each keep theirs. The kind of every stored id is its
title's; the titles that took a source item of another kind through such a number are untangled by the
media module itself (``media.untangle_kinds``), with the catalog's own identity rules.

Revision ID: media_0036
Revises: media_0035
Create Date: 2026-12-12 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "media_0036"
down_revision: str | Sequence[str] | None = "media_0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("external_ids", sa.Column("kind", sa.String(length=40), nullable=True), schema="media")
    op.execute("UPDATE media.external_ids e SET kind = o.kind FROM media.objects o WHERE o.id = e.object_id")
    op.execute("UPDATE media.external_ids SET kind = 'unknown' WHERE kind IS NULL")
    op.alter_column("external_ids", "kind", nullable=False, schema="media")
    op.drop_constraint("pk_external_ids", "external_ids", schema="media", type_="primary")
    op.create_primary_key("pk_external_ids", "external_ids", ["scheme", "value", "kind"], schema="media")


def downgrade() -> None:
    # one id per scheme and value again: where a film and a series share one, the oldest title keeps it
    op.execute(
        """
        DELETE FROM media.external_ids e USING media.external_ids f, media.objects eo, media.objects fo
        WHERE e.scheme = f.scheme AND e.value = f.value AND e.kind <> f.kind
          AND eo.id = e.object_id AND fo.id = f.object_id
          AND (eo.created_at, eo.id) > (fo.created_at, fo.id)
        """
    )
    op.drop_constraint("pk_external_ids", "external_ids", schema="media", type_="primary")
    op.create_primary_key("pk_external_ids", "external_ids", ["scheme", "value"], schema="media")
    op.drop_column("external_ids", "kind", schema="media")
