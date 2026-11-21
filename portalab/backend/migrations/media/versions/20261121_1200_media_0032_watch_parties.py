"""media — watch parties: choosing together, by swiping, what to watch (spec 033, #516)

``media.watch_parties`` (a party: its kind, filters, deck size, match rule, screening time and state),
``media.watch_party_members`` (who takes part: members and household profiles), ``media.watch_party_titles``
(the pool drawn once, its matches) and ``media.watch_party_votes`` (each participant's answers).

Revision ID: media_0032
Revises: media_0031
Create Date: 2026-11-21 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "media_0032"
down_revision: str | Sequence[str] | None = "media_0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)


def upgrade() -> None:
    op.create_table(
        "watch_parties",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("creator_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("filters", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("deck_size", sa.Integer(), nullable=False),
        sa.Column("rule_min", sa.Integer(), nullable=True),
        sa.Column("screening_at", TZ, nullable=False),
        sa.Column("state", sa.String(length=10), nullable=False),
        sa.Column("chosen_id", sa.Uuid(), nullable=True),
        sa.Column("reminded", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("result", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
        sa.Column("closed_at", TZ, nullable=True),
        sa.CheckConstraint("kind IN ('movie', 'series')", name="ck_watch_parties_kind"),
        sa.CheckConstraint("state IN ('open', 'closed', 'cancelled')", name="ck_watch_parties_state"),
        sa.CheckConstraint("deck_size BETWEEN 10 AND 100", name="ck_watch_parties_deck_size"),
        sa.CheckConstraint("rule_min IS NULL OR rule_min >= 2", name="ck_watch_parties_rule_min"),
        sa.ForeignKeyConstraint(
            ["creator_id"],
            ["identity.users.id"],
            name="fk_watch_parties_creator_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["chosen_id"],
            ["media.objects.id"],
            name="fk_watch_parties_chosen_id_objects",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_watch_parties"),
        schema="media",
    )
    op.create_index("ix_watch_parties_due", "watch_parties", ["state", "screening_at"], schema="media")
    op.create_table(
        "watch_party_members",
        sa.Column("party_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("state", sa.String(length=10), nullable=False),
        sa.Column("via", sa.Uuid(), nullable=True),
        sa.Column("finished_at", TZ, nullable=True),
        sa.Column("created_at", TZ, nullable=False),
        sa.Column("updated_at", TZ, nullable=False),
        sa.CheckConstraint(
            "state IN ('invited', 'joined', 'declined', 'left')", name="ck_watch_party_members_state"
        ),
        sa.ForeignKeyConstraint(
            ["party_id"],
            ["media.watch_parties.id"],
            name="fk_watch_party_members_party_id_watch_parties",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["identity.users.id"],
            name="fk_watch_party_members_user_id_users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["via"], ["identity.users.id"], name="fk_watch_party_members_via_users", ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("party_id", "user_id", name="pk_watch_party_members"),
        schema="media",
    )
    op.create_index(
        "ix_watch_party_members_user", "watch_party_members", ["user_id", "state"], schema="media"
    )
    op.create_table(
        "watch_party_titles",
        sa.Column("party_id", sa.Uuid(), nullable=False),
        sa.Column("object_id", sa.Uuid(), nullable=False),
        sa.Column("withdrawn", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("unavailable", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("matched_at", TZ, nullable=True),
        sa.ForeignKeyConstraint(
            ["party_id"],
            ["media.watch_parties.id"],
            name="fk_watch_party_titles_party_id_watch_parties",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["object_id"],
            ["media.objects.id"],
            name="fk_watch_party_titles_object_id_objects",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("party_id", "object_id", name="pk_watch_party_titles"),
        schema="media",
    )
    op.create_table(
        "watch_party_votes",
        sa.Column("party_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("object_id", sa.Uuid(), nullable=False),
        sa.Column("liked", sa.Boolean(), nullable=False),
        sa.Column("at", TZ, nullable=False),
        sa.ForeignKeyConstraint(
            ["party_id"],
            ["media.watch_parties.id"],
            name="fk_watch_party_votes_party_id_watch_parties",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["identity.users.id"], name="fk_watch_party_votes_user_id_users", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["object_id"],
            ["media.objects.id"],
            name="fk_watch_party_votes_object_id_objects",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("party_id", "user_id", "object_id", name="pk_watch_party_votes"),
        schema="media",
    )
    op.create_index(
        "ix_watch_party_votes_last", "watch_party_votes", ["party_id", "user_id", "at"], schema="media"
    )


def downgrade() -> None:
    op.drop_index("ix_watch_party_votes_last", table_name="watch_party_votes", schema="media")
    op.drop_table("watch_party_votes", schema="media")
    op.drop_table("watch_party_titles", schema="media")
    op.drop_index("ix_watch_party_members_user", table_name="watch_party_members", schema="media")
    op.drop_table("watch_party_members", schema="media")
    op.drop_index("ix_watch_parties_due", table_name="watch_parties", schema="media")
    op.drop_table("watch_parties", schema="media")
