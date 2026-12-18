"""ai feature uses, issue 647 — each use of a feature built on the assistant (« Une envie ? »), for the dashboard

Revision ID: ai_0004
Revises: ai_0003
Create Date: 2026-12-23 09:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "ai_0004"
down_revision: str | Sequence[str] | None = "ai_0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "feature_uses",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("feature", sa.String(60), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("latency_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema="ai",
    )
    op.create_index("ix_feature_uses_created_at", "feature_uses", ["created_at"], schema="ai")
    op.create_foreign_key(
        "fk_feature_uses_user_id_users",
        "feature_uses",
        "users",
        ["user_id"],
        ["id"],
        source_schema="ai",
        referent_schema="identity",
        ondelete="CASCADE",
    )


def downgrade() -> None:
    op.drop_index("ix_feature_uses_created_at", table_name="feature_uses", schema="ai")
    op.drop_table("feature_uses", schema="ai")
