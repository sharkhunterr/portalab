"""Schema ``gamification`` (specs/013 data-model). ``transactions`` is the append-only ledger of the three
values (triggers forbid UPDATE/DELETE); ``balances`` is the transactional cache (amount = spendable, never
negative); definitions are append-only versions effective by instant; progress state is per user.
Columns referencing ``identity.users`` carry their foreign key in the migration only."""

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    Float,
    ForeignKey,
    Identity,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from portalab.core.append_only import APPEND_ONLY_INFO
from portalab.core.db import TZDateTime, schema_metadata
from portalab.core.ids import new_id
from portalab.core.privacy_registry import not_personal

# issue 234: ``booster`` — the boosters a reward rule gave (their count), journaled beside the values
VALUE_CHECK = "value IN ('xp', 'contribution', 'coins', 'booster')"


class GamificationBase(DeclarativeBase):
    metadata = schema_metadata("gamification")


class LedgerTransaction(GamificationBase):
    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint(VALUE_CHECK, name="value"),
        CheckConstraint(
            "kind IN ('grant', 'spend', 'refund', 'correction', 'destruction', 'manual', 'reserve', "
            "'reserve_release', 'reserve_consume')",
            name="kind",
        ),
        Index("ix_transactions_user_value", "user_id", "value", "seq"),
        Index("ix_transactions_source", "source_kind", "source_ref"),
        Index("ix_transactions_rule", "user_id", "rule_key", "occurred_at"),
        {"info": APPEND_ONLY_INFO},
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    seq: Mapped[int] = mapped_column(BigInteger, Identity(always=True), nullable=False, unique=True)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    value: Mapped[str] = mapped_column(String(12), nullable=False)
    delta: Mapped[int] = mapped_column(BigInteger, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    source_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    source_ref: Mapped[str | None] = mapped_column(String(200))
    rule_key: Mapped[str | None] = mapped_column(String(96))
    rule_version: Mapped[int | None] = mapped_column(Integer)
    trigger_event_id: Mapped[UUID | None] = mapped_column()
    idempotency_key: Mapped[str] = mapped_column(String(300), nullable=False, unique=True)
    base_amount: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    multiplier: Mapped[float] = mapped_column(Numeric(8, 4), nullable=False, default=1)
    modifiers: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    guards: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    actor_user_id: Mapped[UUID | None] = mapped_column()
    reason: Mapped[str | None] = mapped_column(
        String(200), info=not_personal("an administrator's justification, never about the user")
    )
    reverses_transaction_id: Mapped[UUID | None] = mapped_column(ForeignKey("gamification.transactions.id"))
    occurred_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    profile_id: Mapped[UUID | None] = mapped_column()  # 032: a household master's copy of this profile's row


class Balance(GamificationBase):
    __tablename__ = "balances"
    __table_args__ = (
        CheckConstraint(VALUE_CHECK, name="value"),
        CheckConstraint("amount >= 0", name="amount_non_negative"),
    )

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    value: Mapped[str] = mapped_column(String(12), primary_key=True)
    amount: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    last_seq: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    level: Mapped[int | None] = mapped_column(Integer)
    curve_version: Mapped[int | None] = mapped_column(Integer)


class Reservation(GamificationBase):
    __tablename__ = "reservations"
    __table_args__ = (
        CheckConstraint("status IN ('active', 'released', 'consumed', 'destroyed')", name="status"),
        CheckConstraint("amount > 0", name="amount_positive"),
        Index("ix_reservations_user", "user_id", "status"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    amount: Mapped[int] = mapped_column(BigInteger, nullable=False)
    source_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    source_ref: Mapped[str] = mapped_column(String(200), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(300), nullable=False, unique=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    reserve_tx_id: Mapped[UUID] = mapped_column(ForeignKey("gamification.transactions.id"), nullable=False)
    resolution_tx_id: Mapped[UUID | None] = mapped_column(ForeignKey("gamification.transactions.id"))
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class Withheld(GamificationBase):
    __tablename__ = "withheld"
    __table_args__ = (
        CheckConstraint(VALUE_CHECK, name="value"),
        CheckConstraint("reason IN ('cooldown', 'cap', 'anomaly')", name="reason"),
        CheckConstraint("status IN ('flagged', 'approved', 'rejected', 'dropped')", name="status"),
        Index("ix_withheld_status", "status", "occurred_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    value: Mapped[str] = mapped_column(String(12), nullable=False)
    proposed_delta: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reason: Mapped[str] = mapped_column(String(10), nullable=False)
    source_kind: Mapped[str] = mapped_column(String(24), nullable=False)
    source_ref: Mapped[str | None] = mapped_column(String(200))
    rule_key: Mapped[str | None] = mapped_column(String(96))
    rule_version: Mapped[int | None] = mapped_column(Integer)
    trigger_event_id: Mapped[UUID | None] = mapped_column()
    idempotency_key: Mapped[str] = mapped_column(String(300), nullable=False)
    flag_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("gamification.anomaly_flags.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    decision_reason: Mapped[str | None] = mapped_column(
        String(200), info=not_personal("an administrator's review note")
    )
    reviewed_by: Mapped[UUID | None] = mapped_column()
    occurred_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    reviewed_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class AnomalyFlag(GamificationBase):
    __tablename__ = "anomaly_flags"
    __table_args__ = (
        CheckConstraint("status IN ('open', 'dismissed', 'confirmed')", name="status"),
        Index("ix_anomaly_flags_status", "status", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    window_start: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    evidence: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    reviewed_by: Mapped[UUID | None] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    reviewed_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class RewardRule(GamificationBase):
    __tablename__ = "reward_rules"
    __table_args__ = (CheckConstraint("status IN ('draft', 'active', 'retired')", name="status"),)

    key: Mapped[str] = mapped_column(String(96), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    event_type: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    effective_from: Mapped[datetime | None] = mapped_column(TZDateTime)
    retired_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    created_by: Mapped[UUID | None] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class LevelCurve(GamificationBase):
    __tablename__ = "level_curves"

    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    effective_from: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)


class Achievement(GamificationBase):
    __tablename__ = "achievements"
    __table_args__ = (CheckConstraint("status IN ('active', 'retired')", name="status"),)

    key: Mapped[str] = mapped_column(String(96), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    effective_from: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)


class UserAchievement(GamificationBase):
    __tablename__ = "user_achievements"
    __table_args__ = (UniqueConstraint("user_id", "achievement_key", name="uq_user_achievements"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    achievement_key: Mapped[str] = mapped_column(String(96), nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    unlocked_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    transaction_ids: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)


class Counter(GamificationBase):
    __tablename__ = "counters"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    counter_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    value: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class UsageWindow(GamificationBase):
    __tablename__ = "usage_windows"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    rule_key: Mapped[str] = mapped_column(String(96), primary_key=True)
    window_kind: Mapped[str] = mapped_column(String(8), primary_key=True)
    window_start: Mapped[datetime] = mapped_column(TZDateTime, primary_key=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    amount: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)


class AppliedEvent(GamificationBase):
    """Events already processed by the reward consumer (exactly-once counters and grants)."""

    __tablename__ = "applied_events"

    event_id: Mapped[UUID] = mapped_column(primary_key=True)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    applied_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False, index=True)


class GainContext(GamificationBase):
    """What a gain was about, beyond its rule (the ledger is append-only and names only the triggering event):
    the title, and the other member involved — e.g. a title someone asked for, watched by another member
    (that member is shown to the administration only)."""

    __tablename__ = "gain_contexts"

    event_id: Mapped[UUID] = mapped_column(primary_key=True)
    user_id: Mapped[UUID] = mapped_column(nullable=False)  # FK identity.users (DB), CASCADE
    object: Mapped[str | None] = mapped_column(String(64))  # the media object (its title, shown)
    other_user: Mapped[UUID | None] = mapped_column()  # FK identity.users (DB), SET NULL
    occurred_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class PlayKind(GamificationBase):
    """Issue 160: what a sitting the economy saw was (a play finished or interrupted) — an episode, a film, a
    book, an audiobook, live TV… — so its gains show by kind (the ledger itself is append-only and names only
    the triggering event), with the time it lasted and whether the work was finished."""

    __tablename__ = "play_kinds"
    __table_args__ = (Index("ix_play_kinds_user_occurred", "user_id", "occurred_at"),)

    event_id: Mapped[UUID] = mapped_column(primary_key=True)
    user_id: Mapped[UUID] = mapped_column(nullable=False)  # FK identity.users (DB), CASCADE
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    object: Mapped[str | None] = mapped_column(String(64))  # the media object played (its title, shown)
    finished: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # watched to the end
    watched_s: Mapped[int] = mapped_column(Integer, nullable=False, default=0)  # time watched, listened, read
    occurred_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class ProgressionPreference(GamificationBase):
    """The owner's visibility level for the ``progression`` datum class (021)."""

    __tablename__ = "progression_preferences"
    __table_args__ = (
        CheckConstraint("level IN ('public', 'community', 'leaderboard', 'private')", name="level"),
    )

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    level: Mapped[str] = mapped_column(String(12), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class LeaderboardSnapshot(GamificationBase):
    """Slice B (R13): a materialized ranking per ``(metric, period)``, rebuilt by the leaderboard job.
    ``entries`` hold ``[user_id, score]`` pairs in rank order (ties: earliest attainment, then id);
    visibility is applied at read time, never baked in."""

    __tablename__ = "leaderboard_snapshots"
    __table_args__ = (
        CheckConstraint("period IN ('all', 'month', 'week', '6months', 'year', '3years')", name="period"),
    )

    metric: Mapped[str] = mapped_column(String(32), primary_key=True)
    period: Mapped[str] = mapped_column(String(8), primary_key=True)
    period_start: Mapped[datetime | None] = mapped_column(TZDateTime)
    computed_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    entries: Mapped[list[list[Any]]] = mapped_column(
        JSONB, nullable=False, default=list, info=not_personal("user ids and scores, rebuilt by the job")
    )
    # #66: the same board 24 hours earlier — who gained or lost places
    previous: Mapped[list[list[Any]]] = mapped_column(
        JSONB,
        nullable=False,
        default=list,
        server_default="[]",
        info=not_personal("user ids and scores of the day before, rebuilt by the job"),
    )


class Quest(GamificationBase):
    """Slice C (R11): quests, daily objectives and challenges (a challenge is a time-boxed quest, OQ-62)."""

    __tablename__ = "quests"
    __table_args__ = (
        CheckConstraint("status IN ('active', 'retired')", name="status"),
        CheckConstraint("kind IN ('quest', 'daily', 'challenge', 'discovery')", name="kind"),
    )

    key: Mapped[str] = mapped_column(String(96), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    effective_from: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)


class QuestProgress(GamificationBase):
    """A user's progress on a quest for one period (``once``, a local day or an ISO week); completion
    happens at most once per ``(user, quest, period)``."""

    __tablename__ = "quest_progress"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    quest_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    period_key: Mapped[str] = mapped_column(String(16), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    counts: Mapped[list[int]] = mapped_column(JSONB, nullable=False, default=list)
    completed_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class ErasedMember(GamificationBase):
    """Issue 450: an account erased — its ledger rows stay (append-only, non-identifying, the ledger balances)
    but no administration screen shows them any more: for the administrators, the member is gone."""

    __tablename__ = "erased_members"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    erased_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


def not_erased(column: Any) -> Any:
    """Issue 450: the rows of members still there (an erased account's are left out)."""
    return column.not_in(select(ErasedMember.user_id))


class StreakDay(GamificationBase):
    """027: a day on which a member did something counted by play streaks (one row per user and day)."""

    __tablename__ = "streak_days"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    # #54: a missed day covered by a streak freeze (the streak goes on)
    frozen: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")


class FreezeGrant(GamificationBase):
    """#54: streak freezes bought (one row per purchase: ``source``); those available are the granted ones
    less the days frozen."""

    __tablename__ = "freeze_grants"

    source: Mapped[str] = mapped_column(String(120), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False)
    granted_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Boost(GamificationBase):
    """#55: a gains boost bought in the shop — ``factor`` on the listed values between its start and end
    (a boost bought during another one starts when it ends)."""

    __tablename__ = "boosts"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    source: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    user_id: Mapped[UUID] = mapped_column(nullable=False, index=True)
    factor: Mapped[float] = mapped_column(Float, nullable=False)
    gains: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    starts_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    ends_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class WheelSpin(GamificationBase):
    """Issue 225: a member's spin of the daily wheel — one per day of the economy's time zone; what it drew
    and what it gave (``delta``: the Coins or XP recorded, a loss never more than the balance; ``given``:
    whether the product was offered)."""

    __tablename__ = "wheel_spins"
    __table_args__ = (UniqueConstraint("user_id", "day", name="uq_wheel_spins_user_day"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)  # FK identity.users (DB), CASCADE
    day: Mapped[date] = mapped_column(Date, nullable=False)
    segment: Mapped[str] = mapped_column(String(48), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    amount: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    delta: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    product: Mapped[str | None] = mapped_column(String(96))
    given: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    spun_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class AdventDoor(GamificationBase):
    """Issue 524: a door of the Advent calendar a member opened — one per member, year and day; what it held
    and what it gave (``delta``: the Coins or XP recorded; ``given``: whether the product was offered)."""

    __tablename__ = "advent_doors"
    __table_args__ = (
        UniqueConstraint("user_id", "year", "day", name="uq_advent_doors_user_year_day"),
        CheckConstraint("day BETWEEN 1 AND 25", name="day"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)  # FK identity.users (DB), CASCADE
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    day: Mapped[int] = mapped_column(Integer, nullable=False)
    gift: Mapped[str] = mapped_column(String(48), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    amount: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    delta: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    product: Mapped[str | None] = mapped_column(String(96))
    given: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="false")
    opened_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
