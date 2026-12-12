"""support — tickets kept in step with the problems reported in a request service (#619)

Revision ID: support_0008
Revises: support_0007
Create Date: 2027-01-13 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "support_0008"
down_revision: str | Sequence[str] | None = "support_0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TZ = sa.DateTime(timezone=True)
SOURCES = "'manual', 'ai_diagnosis', 'feedback_conversion', 'automation'"


def upgrade() -> None:
    op.drop_constraint("ck_tickets_source", "tickets", schema="support", type_="check")
    op.create_check_constraint(
        "ck_tickets_source", "tickets", f"source IN ({SOURCES}, 'seerr')", schema="support"
    )
    op.create_table(
        "ticket_links",
        sa.Column("ticket_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("external_id", sa.String(length=64), nullable=False),
        sa.Column("external_resolved", sa.Boolean(), nullable=False),
        sa.Column("external_updated_at", TZ, nullable=True),
        sa.Column("synced_at", TZ, nullable=False),
        sa.ForeignKeyConstraint(
            ["ticket_id"],
            ["support.tickets.id"],
            name="fk_ticket_links_ticket_id_tickets",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("ticket_id", name="pk_ticket_links"),
        sa.UniqueConstraint("service_id", "external_id", name="uq_ticket_links_external"),
        schema="support",
    )
    op.create_table(
        "ticket_comment_links",
        sa.Column("comment_id", sa.Uuid(), nullable=False),
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("external_id", sa.String(length=64), nullable=False),
        sa.ForeignKeyConstraint(
            ["comment_id"],
            ["support.ticket_comments.id"],
            name="fk_ticket_comment_links_comment_id_ticket_comments",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("comment_id", name="pk_ticket_comment_links"),
        sa.UniqueConstraint("service_id", "external_id", name="uq_ticket_comment_links_external"),
        schema="support",
    )
    op.create_table(
        "issue_sync_state",
        sa.Column("service_id", sa.Uuid(), nullable=False),
        sa.Column("pulled_until", TZ, nullable=True),
        sa.Column("since", TZ, nullable=False),
        sa.PrimaryKeyConstraint("service_id", name="pk_issue_sync_state"),
        schema="support",
    )


def downgrade() -> None:
    op.drop_table("issue_sync_state", schema="support")
    op.drop_table("ticket_comment_links", schema="support")
    op.drop_table("ticket_links", schema="support")
    op.execute("UPDATE support.tickets SET source = 'automation' WHERE source = 'seerr'")
    op.drop_constraint("ck_tickets_source", "tickets", schema="support", type_="check")
    op.create_check_constraint("ck_tickets_source", "tickets", f"source IN ({SOURCES})", schema="support")
