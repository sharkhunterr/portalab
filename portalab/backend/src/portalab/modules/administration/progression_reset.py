"""Issue 557 — the portal starts again from zero on the levels: every member's progression erased in one go.

What goes is each module's to say (``admin.progression_reset`` participants: the economy, the shop, the cards,
the statistics unlocked, what Media keeps of the purchases); this service only orchestrates — **one reset at
a time** (a PostgreSQL advisory lock, whichever process serves), **a backup first** (the portal's own,
awaited, encrypted with the passphrase given: if it fails nothing is erased), then **every participant in one
transaction** with the event and the audit entry (counts and the backup's name, never a member's data). Once
committed, the participants' effects outside the database are withdrawn and the members' looks they no longer
own fall back to the default (their preferences checked again). The accounts, the definitions, the services
and the media history stay. The typed word and the password are checked by the API before anything runs."""

import unicodedata
from collections.abc import Awaitable, Callable
from typing import Any

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from portalab.capabilities.progression_reset import CAPABILITY
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.audit_port import AuditRecord, AuditSink
from portalab.core.authz_port import Principal, ResourceRef
from portalab.core.db import Database
from portalab.core.errors import Conflict, Unavailable, ValidationFailed
from portalab.core.event_port import EventPublisher
from portalab.core.ids import new_id
from portalab.core.logging import get_logger
from portalab.core.time import Clock, utc_now
from portalab.modules.administration.backup.service import BackupBusy, BackupRefused, BackupService
from portalab.modules.administration.config.service import ConfigService

log = get_logger(__name__)

# the word typed to confirm, in each language of the interface (compared without case nor accents)
WORDS = {"en": "RESET", "fr": "RÉINITIALISER"}
EVENT = "admin.progression_reset"
LOCK = "portalab:progression_reset"
BACKUP_REASON = "before-progression-reset"


def _plain(word: str) -> str:
    decomposed = unicodedata.normalize("NFKD", word.strip())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).casefold()


ACCEPTED = frozenset(_plain(word) for word in WORDS.values())


def confirmed(word: str) -> bool:
    """Whether ``word`` is the confirmation word of one of the interface's languages."""
    return _plain(word) in ACCEPTED


class ResetNotConfirmed(ValidationFailed):
    default_code = "progression_reset.confirm"
    default_title = "Type the confirmation word"


class ResetBusy(Conflict):
    default_code = "progression_reset.busy"
    default_title = "A progression reset is already running"


class ResetRefused(Conflict):
    default_code = "progression_reset.failed"
    default_title = "The progression reset was refused"


class ProgressionReset:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        audit: AuditSink,
        events: EventPublisher,
        config: ConfigService,
        backups: Callable[[], BackupService | None],
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.audit = audit
        self.events = events
        self.config = config
        self.backups = backups  # set by the wiring after the module (it knows the data folder)
        self.clock = clock

    async def _preview(self, session: Any) -> dict[str, Any]:
        members: set[Any] = set()
        counts: dict[str, dict[str, int]] = {}
        for registration in self.capabilities.system_providers(CAPABILITY):
            preview = await registration.provider.preview(session)
            counts[registration.instance_ref] = {key: int(value) for key, value in preview.counts.items()}
            members |= set(preview.members)
        return {"members": len(members), "counts": counts}

    async def preview(self) -> dict[str, Any]:
        """What a reset would erase now: the members concerned and each participant's totals."""
        async with self.database.session() as session:
            preview = await self._preview(session)
        return {**preview, "backup": self.backups() is not None}

    async def run(self, actor: Principal, passphrase: str) -> dict[str, Any]:
        backups = self.backups()
        if backups is None:
            raise Unavailable(
                "Backups are not available: nothing was erased.", code="progression_reset.no_backup"
            )
        async with self.database.engine.connect() as holder:
            taken = await holder.scalar(
                text("SELECT pg_try_advisory_lock(hashtextextended(:k, 0))"), {"k": LOCK}
            )
            await holder.commit()  # the lock is the session's: it outlives this transaction
            if not taken:
                raise ResetBusy("A progression reset is already running.")
            try:
                return await self._run(actor, passphrase, backups)
            finally:
                await holder.execute(text("SELECT pg_advisory_unlock(hashtextextended(:k, 0))"), {"k": LOCK})
                await holder.commit()

    async def _run(self, actor: Principal, passphrase: str, backups: BackupService) -> dict[str, Any]:
        try:
            backup = await backups.save_now(actor, passphrase, reason=BACKUP_REASON)
        except (BackupRefused, BackupBusy):
            raise
        except Exception as exc:
            log.exception("progression reset: the backup failed")
            raise ResetRefused(
                "The backup could not be made: nothing was erased.", code="progression_reset.backup_failed"
            ) from exc
        reset = new_id()
        after: list[Callable[[], Awaitable[None]]] = []
        try:
            async with self.database.unit_of_work() as uow:
                session = uow.session
                erased = await self._preview(session)
                rows: dict[str, dict[str, int]] = {}
                for registration in self.capabilities.system_providers(CAPABILITY):
                    outcome = await registration.provider.reset(session)
                    rows[registration.instance_ref] = {k: int(v) for k, v in outcome.counts.items()}
                    after.extend(outcome.after_commit)
                summary: dict[str, Any] = {
                    "reset": str(reset),
                    "members": erased["members"],
                    "erased": erased["counts"],
                    "rows": rows,
                    "backup": backup["name"],
                }
                published = await self.events.publish(
                    session,
                    EVENT,
                    {"reset": str(reset), "members": erased["members"], "backup": backup["name"]},
                    occurred_at=utc_now(self.clock),
                    actor=actor,
                    source="administration",
                    dedup_key=f"{EVENT}:{reset}",
                )
                await self.audit.record(
                    session,
                    AuditRecord(
                        action=EVENT,
                        actor=actor,
                        resource=ResourceRef("economy", "progression"),
                        decision="allow",
                        result="success",
                        context=summary,
                        sensitive=True,
                        event_id=published.event_id,
                    ),
                )
        except DBAPIError as exc:  # e.g. the portal's role does not own a table: everything rolled back
            log.exception("progression reset: rolled back")
            raise ResetRefused("The reset could not be completed: nothing was erased.") from exc
        for step in after:  # what the purchases granted outside the database, withdrawn
            try:
                await step()
            except Exception:
                log.warning("progression reset: an effect was not withdrawn")
        try:  # the looks sold in the shop a member no longer owns: back to the default
            summary["preferences"] = await self.config.drop_invalid_user_values(
                actor, reason="progression reset"
            )
        except Exception:
            log.warning("progression reset: preferences not checked again")
            summary["preferences"] = 0
        log.warning(
            "progression reset",
            extra={
                "fields": {"by": str(actor.user_id), "members": erased["members"], "backup": backup["name"]}
            },
        )
        return summary
