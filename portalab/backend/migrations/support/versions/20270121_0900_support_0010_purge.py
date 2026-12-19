"""support — a ticket or a feedback deleted for good, by an administrator

The ticket history and the feedback conversions stay append-only, with one exception: their rows may be
deleted for the one ticket (``portalab.purge_ticket``) or feedback (``portalab.purge_feedback``) the
transaction names with ``set_config(..., true)`` — the administrator's deletion, which removes the whole of
it. Nothing else changes: an update is still refused, and so is a delete anywhere else.

Revision ID: support_0010
Revises: support_0009
Create Date: 2026-12-19 19:30:00
"""

from collections.abc import Sequence

from alembic import op

from portalab.core.append_only import FUNCTION

revision: str = "support_0010"
down_revision: str | Sequence[str] | None = "support_0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

HISTORY_GUARD = """
CREATE OR REPLACE FUNCTION support.protect_ticket_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.ticket_id::text = current_setting('portalab.purge_ticket', true) THEN
            RETURN OLD;
        END IF;
        RAISE EXCEPTION 'support.ticket_history is append-only';
    END IF;
    IF (NEW.ticket_id, NEW.seq, NEW.kind, NEW.data, NEW.created_at)
         IS DISTINCT FROM (OLD.ticket_id, OLD.seq, OLD.kind, OLD.data, OLD.created_at)
       OR (NEW.actor_id IS DISTINCT FROM OLD.actor_id AND NEW.actor_id IS NOT NULL) THEN
        RAISE EXCEPTION 'support.ticket_history is append-only';
    END IF;
    RETURN NEW;
END $$
"""
OLD_HISTORY_GUARD = """
CREATE OR REPLACE FUNCTION support.protect_ticket_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'support.ticket_history is append-only';
    END IF;
    IF (NEW.ticket_id, NEW.seq, NEW.kind, NEW.data, NEW.created_at)
         IS DISTINCT FROM (OLD.ticket_id, OLD.seq, OLD.kind, OLD.data, OLD.created_at)
       OR (NEW.actor_id IS DISTINCT FROM OLD.actor_id AND NEW.actor_id IS NOT NULL) THEN
        RAISE EXCEPTION 'support.ticket_history is append-only';
    END IF;
    RETURN NEW;
END $$
"""
CONVERSIONS_GUARD = """
CREATE OR REPLACE FUNCTION support.protect_feedback_conversions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' AND OLD.feedback_id::text = current_setting('portalab.purge_feedback', true) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'support.feedback_conversions is append-only';
END $$
"""
ROW_TRIGGER = '"feedback_conversions_append_only_row"'


def upgrade() -> None:
    op.execute(HISTORY_GUARD)
    op.execute(CONVERSIONS_GUARD)
    op.execute(f"DROP TRIGGER IF EXISTS {ROW_TRIGGER} ON support.feedback_conversions")
    op.execute(
        f"CREATE TRIGGER {ROW_TRIGGER} BEFORE UPDATE OR DELETE ON support.feedback_conversions "
        "FOR EACH ROW EXECUTE FUNCTION support.protect_feedback_conversions()"
    )


def downgrade() -> None:
    op.execute(f"DROP TRIGGER IF EXISTS {ROW_TRIGGER} ON support.feedback_conversions")
    op.execute(
        f"CREATE TRIGGER {ROW_TRIGGER} BEFORE UPDATE OR DELETE ON support.feedback_conversions "
        f"FOR EACH ROW EXECUTE FUNCTION {FUNCTION}()"
    )
    op.execute("DROP FUNCTION IF EXISTS support.protect_feedback_conversions()")
    op.execute(OLD_HISTORY_GUARD)
