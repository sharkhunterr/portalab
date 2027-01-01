"""Schema ``media`` (specs/024-media/data-model.md). Objects are never deleted when a source disappears;
``service_id`` and source references are opaque (no FK outside the module except ``identity.users``)."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from portalab.core.db import TZDateTime, schema_metadata
from portalab.core.ids import new_id
from portalab.core.privacy_registry import not_personal, pii

# ``user_id`` columns reference ``identity.users(id)`` through foreign keys created in the migration only.


class MediaBase(DeclarativeBase):
    metadata = schema_metadata("media")


class MediaObject(MediaBase):
    __tablename__ = "objects"
    __table_args__ = (
        CheckConstraint("status IN ('active', 'hidden', 'merged')", name="status"),
        Index("ix_objects_kind_title", "kind", "sort_title"),
        Index("ix_objects_parent", "parent_id", "position"),
        Index("ix_objects_first_seen", "first_seen_at"),  # #299: what arrived lately
        Index(
            "ix_objects_search_text",
            "search_text",
            postgresql_using="gin",
            postgresql_ops={"search_text": "gin_trgm_ops"},
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    parent_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id"))
    position: Mapped[int | None] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    sort_title: Mapped[str] = mapped_column(String(500), nullable=False)
    year: Mapped[int | None] = mapped_column(Integer)
    available: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    effective: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    # #92: what the search reads — computed by the database from the title, its series and its people
    search_text: Mapped[str] = mapped_column(Text, nullable=False, server_default="", default="")
    field_provenance: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    merged_into: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id"))
    first_seen_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    # #499: when the library last made it available (none while it never was) — a followed title's arrival
    available_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class ExternalId(MediaBase):
    __tablename__ = "external_ids"
    __table_args__ = (Index("ix_external_ids_object", "object_id"),)

    scheme: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[str] = mapped_column(String(200), primary_key=True)
    # #612: TMDB and TVDB number films, series, seasons and episodes apart — an id names one kind of title
    kind: Mapped[str] = mapped_column(String(40), primary_key=True)
    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), nullable=False)


class SourceItem(MediaBase):
    __tablename__ = "source_items"
    __table_args__ = (
        UniqueConstraint("service_id", "external_id", name="uq_source_items_service_external"),
        CheckConstraint("availability IN ('available', 'unavailable', 'unknown')", name="availability"),
        Index("ix_source_items_object", "object_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    object_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id"))
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    source_system: Mapped[str] = mapped_column(String(120), nullable=False)
    capability: Mapped[str] = mapped_column(String(64), nullable=False)
    external_id: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False)
    availability: Mapped[str] = mapped_column(String(12), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    observed_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    first_seen_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class FieldCandidate(MediaBase):
    __tablename__ = "field_candidates"

    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), primary_key=True)
    field: Mapped[str] = mapped_column(String(40), primary_key=True)
    source_system: Mapped[str] = mapped_column(String(120), primary_key=True)  # ``admin`` = override
    source_item_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.source_items.id"))
    value: Mapped[Any] = mapped_column(JSONB, nullable=False)
    observed_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class ObjectTag(MediaBase):
    __tablename__ = "object_tags"
    __table_args__ = (
        CheckConstraint("tag_kind IN ('genre', 'tag', 'keyword', 'person')", name="tag_kind"),
        Index("ix_object_tags_value", "tag_kind", "value"),
    )

    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), primary_key=True)
    tag_kind: Mapped[str] = mapped_column(String(10), primary_key=True)
    value: Mapped[str] = mapped_column(String(120), primary_key=True)


class Credit(MediaBase):
    """#92 — who is behind a title and as what (``author``, ``narrator``, ``director``, ``writer``,
    ``creator``, ``cast``, ``artist``), from the library's fields (``library``) and the metadata provider's
    people (``metadata``, with a portrait); written by the database itself (migration media_0008)."""

    __tablename__ = "credits"
    __table_args__ = (
        CheckConstraint("source IN ('library', 'metadata')", name="source"),
        Index("ix_credits_name", "name"),
        Index(
            "ix_credits_folded",
            "folded",
            postgresql_using="gin",
            postgresql_ops={"folded": "gin_trgm_ops"},
        ),
    )

    object_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.objects.id", ondelete="CASCADE"), primary_key=True
    )
    source: Mapped[str] = mapped_column(String(8), primary_key=True)
    name: Mapped[str] = mapped_column(
        String(200),
        primary_key=True,
        info=not_personal("a public credit of a published work (cast, director, author), not a member"),
    )
    role: Mapped[str] = mapped_column(String(10), primary_key=True)
    image: Mapped[str | None] = mapped_column(String(300))
    folded: Mapped[str] = mapped_column(Text, nullable=False)  # ``media.search_fold(name)``
    position: Mapped[int] = mapped_column(Integer, nullable=False)  # the billing order
    ref: Mapped[str | None] = mapped_column(String(40))  # the person's id at the provider (TMDB)


class MatchCandidate(MediaBase):
    __tablename__ = "match_candidates"
    __table_args__ = (
        UniqueConstraint("object_a", "object_b", name="uq_match_candidates_pair"),
        CheckConstraint("state IN ('proposed', 'accepted', 'rejected')", name="state"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    object_a: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), nullable=False)
    object_b: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), nullable=False)
    score: Mapped[float] = mapped_column(Float, nullable=False)
    evidence: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    state: Mapped[str] = mapped_column(String(10), nullable=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    decided_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class MergeLog(MediaBase):
    """Append-only: every merge/split with the pointers needed to reverse it."""

    __tablename__ = "merge_log"
    __table_args__ = (CheckConstraint("action IN ('merge', 'split')", name="action"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    action: Mapped[str] = mapped_column(String(8), nullable=False)
    object_id: Mapped[UUID] = mapped_column(nullable=False)  # surviving / restored object
    other_id: Mapped[UUID] = mapped_column(nullable=False)  # merged-away / split-off object
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Image(MediaBase):
    __tablename__ = "images"
    __table_args__ = (
        UniqueConstraint("object_id", "role", name="uq_images_object_role"),
        CheckConstraint("role IN ('poster', 'backdrop', 'thumb')", name="role"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), nullable=False)
    role: Mapped[str] = mapped_column(String(10), nullable=False)
    blob_key: Mapped[str] = mapped_column(String(200), nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    source_ref: Mapped[str] = mapped_column(String(300), nullable=False)
    source_item_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.source_items.id"))
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class UserLink(MediaBase):
    __tablename__ = "user_links"
    __table_args__ = (
        UniqueConstraint("service_id", "external_user_id", name="uq_user_links_external"),
        UniqueConstraint("user_id", "service_id", name="uq_user_links_user_service"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    external_user_id: Mapped[str] = mapped_column(
        String(200), nullable=False, info=pii("identifier", tombstone="erased")
    )
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    # the account's name on the service (« jeremie »), shown in place of its id when the service tells it
    username: Mapped[str | None] = mapped_column(String(200), info=pii("identifier"))


class LibraryAccess(MediaBase):
    """Issue 586: a member's own access to a library (Grimmory), given once by signing in there as
    themselves — the portal keeps only the tokens the library gave back, encrypted (the secret box), never
    the password. ``linked`` while it holds, ``expired`` once the library refused it (sign in again); a row
    without tokens (``none``) only counts the wrong passwords (throttled). Household profiles use their
    master's. The foreign key to ``identity.users`` is the migration's (it goes with the account)."""

    __tablename__ = "library_access"
    __table_args__ = (CheckConstraint("state IN ('none', 'linked', 'expired')", name="state"),)

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    service_id: Mapped[UUID] = mapped_column(primary_key=True)
    state: Mapped[str] = mapped_column(String(8), nullable=False)
    account: Mapped[str | None] = mapped_column(String(200), info=pii("identifier", tombstone="erased"))
    username: Mapped[str | None] = mapped_column(String(128), info=pii("identifier"))
    access_token: Mapped[str | None] = mapped_column(
        String(8192), info=not_personal("an encrypted access token")
    )
    access_expires_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    refresh_token: Mapped[str | None] = mapped_column(
        String(8192), info=not_personal("an encrypted renewal token")
    )
    failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    blocked_until: Mapped[datetime | None] = mapped_column(TZDateTime)
    sessions_at: Mapped[datetime | None] = mapped_column(TZDateTime)  # the latest of their sessions read
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class PlaybackSession(MediaBase):
    __tablename__ = "playback_sessions"
    __table_args__ = (
        CheckConstraint(
            "state IN ('playing', 'paused', 'buffering', 'stopped', 'stale', 'interrupted')", name="state"
        ),
        Index("ix_playback_sessions_user", "user_id", "updated_at"),
    )

    session_key: Mapped[str] = mapped_column(String(300), primary_key=True)
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    user_id: Mapped[UUID | None] = mapped_column()
    external_user_id: Mapped[str | None] = mapped_column(String(200), info=pii("activity"))
    object_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id"))
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    state: Mapped[str] = mapped_column(String(12), nullable=False)
    position_s: Mapped[float] = mapped_column(Float, nullable=False)
    max_position_s: Mapped[float] = mapped_column(Float, nullable=False)
    duration_s: Mapped[float | None] = mapped_column(Float)
    device: Mapped[str | None] = mapped_column(String(120), info=pii("activity"))
    # #47: what the source calls it, for a session the library cannot resolve (live TV)
    title: Mapped[str | None] = mapped_column(String(500))
    subtitle: Mapped[str | None] = mapped_column(String(500))
    channel: Mapped[str | None] = mapped_column(String(200))
    started_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    as_of: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    last_event_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    start_position_s: Mapped[float | None] = mapped_column(Float)  # #94: where this sitting began
    state_seq: Mapped[int] = mapped_column(Integer, nullable=False)
    ended: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # 032: the household profile that watched it with the portal's player (the account is its master's)
    played_by: Mapped[UUID | None] = mapped_column()


class ScreenBeat(MediaBase):
    """Issue 439: a minute a household profile spent on the portal (its tab in view) — its screen time when
    its master counts all of Portalab, not its media only. Kept a week."""

    __tablename__ = "screen_beats"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    minute: Mapped[datetime] = mapped_column(TZDateTime, primary_key=True)


class CncVisa(MediaBase):
    """Issue 478: a film's exploitation visa as the CNC lists it (its open data) — its decision tells the
    French classification in full (« Tout public », « Avertissement », « Interdit -12 ans »…)."""

    __tablename__ = "cnc_visas"
    __table_args__ = (Index("ix_cnc_visas_key_year", "key", "year"),)

    visa: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(400), nullable=False)
    key: Mapped[str] = mapped_column(String(200), nullable=False)  # the title folded, to match on
    year: Mapped[int | None] = mapped_column(Integer)
    direction: Mapped[str | None] = mapped_column(
        String(300), info=not_personal("a public credit of a published film (its direction), not a member")
    )
    decision: Mapped[str] = mapped_column(String(80), nullable=False)


class PortalStream(MediaBase):
    """032: who started a stream with the portal's player — the media server only knows the account, which a
    household profile shares with its master; the live session it reports is told the profile's by this."""

    __tablename__ = "portal_streams"
    __table_args__ = (Index("ix_portal_streams_item", "service_id", "item", "started_at"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    account: Mapped[str | None] = mapped_column(String(200), info=pii("activity"))
    item: Mapped[str] = mapped_column(
        String(200), nullable=False, info=not_personal("a media server item id")
    )
    started_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class HistoryEntry(MediaBase):
    """Rebuildable projection of playback events (the 007 event stream is the record)."""

    __tablename__ = "history_entries"
    __table_args__ = (
        UniqueConstraint("event_id", name="uq_history_entries_event"),
        CheckConstraint("kind IN ('session', 'progress', 'finished')", name="kind"),
        Index("ix_history_entries_user", "user_id", "occurred_at"),
        Index("ix_history_entries_object", "object_id", "occurred_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    event_id: Mapped[UUID] = mapped_column(nullable=False)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)
    source_system: Mapped[str] = mapped_column(String(120), nullable=False)
    session_key: Mapped[str | None] = mapped_column(String(300))
    position_from_s: Mapped[float] = mapped_column(Float, nullable=False)
    position_to_s: Mapped[float] = mapped_column(Float, nullable=False)
    consumed_s: Mapped[float] = mapped_column(Float, nullable=False)
    completed: Mapped[bool] = mapped_column(Boolean, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    received_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class UserProgress(MediaBase):
    __tablename__ = "user_progress"
    __table_args__ = (CheckConstraint("state IN ('in_progress', 'finished')", name="state"),)

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), primary_key=True)
    resume_position_s: Mapped[float] = mapped_column(Float, nullable=False)
    percent: Mapped[float] = mapped_column(Float, nullable=False)
    state: Mapped[str] = mapped_column(String(12), nullable=False)
    last_occurred_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class BookPosition(MediaBase):
    """#20, #21: where a member stopped in a book, in the portal's own listening or reading — per format
    (``audio``, ``epub``, ``pdf``, ``cbx``): a position in seconds (audio), an EPUB CFI or a page number.
    Kept here for every member; written back to the service too when it keeps the member's progress."""

    __tablename__ = "book_positions"
    __table_args__ = (Index("ix_book_positions_user", "user_id", "updated_at"),)

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    object_id: Mapped[UUID] = mapped_column(ForeignKey("media.objects.id"), primary_key=True)
    format: Mapped[str] = mapped_column(String(8), primary_key=True)
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    external_id: Mapped[str] = mapped_column(String(200), nullable=False)
    file_ref: Mapped[str | None] = mapped_column(String(80))
    position: Mapped[str] = mapped_column(String(2000), nullable=False)
    track: Mapped[int | None] = mapped_column(Integer)
    percent: Mapped[float] = mapped_column(Float, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    event_at: Mapped[datetime | None] = mapped_column(TZDateTime)  # the last progress event published
    # #94: the sitting under way — its session, where and when it began (the minutes it counts)
    session_ref: Mapped[str | None] = mapped_column(String(64))
    session_start_s: Mapped[float | None] = mapped_column(Float)
    session_started_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    # #256: the sitting over (its minutes counted, once) — and the minutes it had reached, for ending it
    # when the member's page went away without a word
    session_ended_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    # issue 558: what the player last said (playing, paused…) — « playing now » tells a paused book apart
    state: Mapped[str | None] = mapped_column(String(12))
    session_watched_s: Mapped[float | None] = mapped_column(Float)


class QuotaUnits(MediaBase):
    __tablename__ = "request_quota_units"
    __table_args__ = (CheckConstraint("units_remaining >= 0", name="units_remaining"),)

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    units_remaining: Mapped[int] = mapped_column(BigInteger, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class QuotaLedger(MediaBase):
    """Append-only ledger of extra request units (credited by 015, consumed by requests)."""

    __tablename__ = "request_quota_ledger"
    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_request_quota_ledger_idempotency"),
        CheckConstraint("reason IN ('purchase', 'refund', 'consumption', 'admin')", name="reason"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    delta: Mapped[int] = mapped_column(BigInteger, nullable=False)
    reason: Mapped[str] = mapped_column(String(12), nullable=False)
    source_ref: Mapped[str] = mapped_column(String(200), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class RescueLedger(MediaBase):
    """#57: a member's rescues — credited by the shop (``purchase``), spent saving a title from the cleanup
    tool's deletion (``rescue``, with the title). The balance is the sum of ``delta``."""

    __tablename__ = "rescues"
    __table_args__ = (
        UniqueConstraint("source_ref", name="uq_rescues_source_ref"),
        CheckConstraint("reason IN ('purchase', 'rescue', 'admin')", name="reason"),
        Index("ix_rescues_user", "user_id"),
        Index("ix_rescues_object", "object_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(String(12), nullable=False)
    source_ref: Mapped[str] = mapped_column(String(200), nullable=False)
    object_id: Mapped[UUID | None] = mapped_column()
    title: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class RadioCreditLedger(MediaBase):
    """Issue 184: a member's requests to the radio's DJ — credits bought in the shop (``purchase``, +N), each
    request (``ask``: 0 when free, -1 when a credit paid for it). The balance is the sum of ``delta``; the
    free requests of the day are the day's ``ask`` rows at 0."""

    __tablename__ = "radio_credits"
    __table_args__ = (
        UniqueConstraint("source_ref", name="uq_radio_credits_source_ref"),
        CheckConstraint("reason IN ('purchase', 'ask', 'admin')", name="reason"),
        Index("ix_radio_credits_user", "user_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(String(12), nullable=False)
    source_ref: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class RadioSitting(MediaBase):
    """Issue 259: a member's sitting in front of the radio — the seconds the stream was relayed to them,
    across the streams it took (the player opens a new one at each play). It ends once nothing more was heard
    for a while, and its minutes then count, once (``media.radio_listened``)."""

    __tablename__ = "radio_sittings"
    __table_args__ = (
        Index("ix_radio_sittings_user", "user_id", "updated_at"),
        Index("ix_radio_sittings_open", "updated_at", postgresql_where=text("ended_at IS NULL")),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    seconds: Mapped[float] = mapped_column(Float, nullable=False)
    started_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class LiveSitting(MediaBase):
    """Issue 558: a member watching a live TV channel with the portal's player — opened when the channel is
    tuned, kept alive by the player's reports, ended when it stops (or nothing is heard for a while). What
    « playing now » shows of the portal's live TV, which the media server does not list among its sessions."""

    __tablename__ = "live_sittings"
    __table_args__ = (
        Index("ix_live_sittings_open", "updated_at", postgresql_where=text("ended_at IS NULL")),
    )

    session: Mapped[str] = mapped_column(String(64), primary_key=True)  # the tuner's session
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    channel: Mapped[str] = mapped_column(String(200), nullable=False)
    state: Mapped[str] = mapped_column(String(12), nullable=False)
    started_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class MetadataImage(MediaBase):
    """Issue 571: which stored picture is a metadata provider's image (TMDB, fanart.tv) at a size — so a
    picture fetched once is served from the blob store after a restart too (the link lived in memory only:
    every picture was fetched again, the stored ones never read nor removed). ``used_at`` says when it was
    last served (to the day): one unused for a long while is swept with its file."""

    __tablename__ = "metadata_images"
    __table_args__ = (Index("ix_metadata_images_used", "used_at"),)

    ref: Mapped[str] = mapped_column(String(500), primary_key=True)
    size: Mapped[str] = mapped_column(String(32), primary_key=True)  # a size, or « preview »/« full »
    blob_key: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    used_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Lookup(MediaBase):
    """Issue 625: an answer of a metadata service (a saga, a book series, a person, a title's extras…), kept
    as the administrator chose (``media.metadataCache.mode``): ``args`` how it was asked (the worker asks
    it again with them), ``answer`` what the service told (``told``: an answer, not the lack of one),
    ``seen_at`` when a page last showed it (to the day) — nothing of a member."""

    __tablename__ = "lookups"
    __table_args__ = (Index("ix_lookups_seen", "seen_at"), Index("ix_lookups_asked", "asked_at"))

    key: Mapped[str] = mapped_column(String(64), primary_key=True)  # sha256 of kind, service, args
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    service: Mapped[str] = mapped_column(String(64), nullable=False)
    args: Mapped[Any] = mapped_column(JSONB, nullable=False)
    answer: Mapped[Any] = mapped_column(JSONB, nullable=True)
    told: Mapped[bool] = mapped_column(Boolean, nullable=False)
    asked_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    seen_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class TasteVerdict(MediaBase):
    """Issue 190: what a member said of a work — ``like``, ``dislike`` (not for me) or ``later`` (to watch,
    read or play later). One per member and work (a film, a series, a book, a game…: an episode's goes to its
    series); it weighs on their taste beside what the services tell they watched, read and played."""

    __tablename__ = "taste"
    __table_args__ = (
        CheckConstraint("verdict IN ('like', 'dislike', 'later')", name="verdict"),
        Index("ix_taste_user", "user_id", "verdict", "updated_at"),
    )

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    object_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.objects.id", ondelete="CASCADE"), primary_key=True
    )
    verdict: Mapped[str] = mapped_column(String(8), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Follow(MediaBase):
    """#299: what a member follows for « Mon fil » — a person (by the name the library credits them under), a
    title (a series, a saga's work: its object) or a genre. Private: nobody else ever sees it."""

    __tablename__ = "follows"
    __table_args__ = (
        CheckConstraint("kind IN ('person', 'title', 'genre')", name="kind"),
        Index("ix_follows_user", "user_id", "created_at"),
    )

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(8), primary_key=True)
    ref: Mapped[str] = mapped_column(String(200), primary_key=True, info=not_personal("a followed subject"))
    label: Mapped[str] = mapped_column(String(200), nullable=False, info=not_personal("its name as shown"))
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class FeedNotified(MediaBase):
    """#299: when a member was last told what arrived in « Mon fil » — never twice for the same arrivals."""

    __tablename__ = "feed_notified"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    notified_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class FeedSeen(MediaBase):
    """#299: when a member last opened « Mon fil » — what arrived since is unread."""

    __tablename__ = "feed_seen"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    seen_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class MediaRequest(MediaBase):
    __tablename__ = "requests"
    __table_args__ = (
        UniqueConstraint("service_id", "external_request_id", name="uq_requests_service_external"),
        UniqueConstraint("idempotency_key", name="uq_requests_idempotency"),
        CheckConstraint(
            "state IN ('pending', 'approved', 'declined', 'processing', 'available', 'failed', 'cancelled')",
            name="state",
        ),
        Index("ix_requests_requester", "requester_user_id", "requested_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    object_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id"))
    external_ref: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)  # ids, kind, title
    requester_user_id: Mapped[UUID | None] = mapped_column()
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    external_request_id: Mapped[str | None] = mapped_column(String(200))
    state: Mapped[str] = mapped_column(String(12), nullable=False)
    source_state: Mapped[str] = mapped_column(String(60), nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(200))
    counted: Mapped[str] = mapped_column(String(10), nullable=False)  # ``base`` or ``extra`` quota
    requested_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Review(MediaBase):
    """#355: a member's review of a work they watched, read, listened to or played — a rating from 1 to 5,
    and a few words if they want. One per member and work (an episode's goes to its series)."""

    __tablename__ = "reviews"
    __table_args__ = (
        CheckConstraint("rating BETWEEN 1 AND 5", name="rating"),
        Index("ix_reviews_object", "object_id", "updated_at"),
    )

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    object_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.objects.id", ondelete="CASCADE"), primary_key=True
    )
    rating: Mapped[int] = mapped_column(Integer, nullable=False)
    comment: Mapped[str | None] = mapped_column(Text, info=pii("content"))
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Activity(MediaBase):
    """027 — one play or reading session as a source recorded it (raw history, Telemetra-style): ingested
    from ``media.activity_history`` providers (backfill, then incremental) and from ended live sessions of
    services without a history. ``counted`` is false for a row another source of the same ``family``
    reports better (Tautulli over Plex), so statistics never count a play twice."""

    __tablename__ = "activity"
    __table_args__ = (
        UniqueConstraint("service_id", "ref", name="uq_activity_service_ref"),
        CheckConstraint(
            "kind IN ('movie', 'episode', 'live', 'track', 'book', 'audiobook', 'game', 'radio', 'other')",
            name="kind",
        ),
        Index("ix_activity_started", "started_at"),
        Index("ix_activity_user", "user_id", "started_at"),
        Index("ix_activity_work", "work_id", "started_at"),
        Index("ix_activity_family", "family", "priority", "started_at"),
        Index("ix_activity_external_user", "service_id", "external_user_id"),
        # issue 626: the portal's sittings not told to their library yet
        Index(
            "ix_activity_untold",
            "user_id",
            "service_id",
            postgresql_where=text("told_at IS NULL AND ref LIKE 'portal:%'"),
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    service_id: Mapped[UUID] = mapped_column(nullable=False)
    ref: Mapped[str] = mapped_column(String(200), nullable=False)
    family: Mapped[str | None] = mapped_column(String(40))
    priority: Mapped[int] = mapped_column(Integer, nullable=False)
    counted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    external_user_id: Mapped[str] = mapped_column(
        String(200), nullable=False, info=pii("activity", tombstone="erased")
    )
    user_id: Mapped[UUID | None] = mapped_column()
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    title: Mapped[str] = mapped_column(String(500), nullable=False)
    parent_title: Mapped[str | None] = mapped_column(String(500))
    object_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id", ondelete="SET NULL"))
    work_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id", ondelete="SET NULL"))
    item_external_id: Mapped[str | None] = mapped_column(String(200))
    ids: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    year: Mapped[int | None] = mapped_column(Integer)
    started_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    stopped_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    watched_s: Mapped[float] = mapped_column(Float, nullable=False)
    duration_s: Mapped[float | None] = mapped_column(Float)
    progress: Mapped[float | None] = mapped_column(Float)
    device: Mapped[str | None] = mapped_column(String(120), info=pii("activity"))
    platform: Mapped[str | None] = mapped_column(String(60))
    stream: Mapped[str | None] = mapped_column(String(12))  # direct, copy, transcode (027)
    quality: Mapped[str | None] = mapped_column(String(12))  # 4k, 1080p, 720p, sd (027)
    received_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    # #94: when this play was turned into the progression's ``media.playback_finished`` (the live watch
    # missed it) — at most once
    rewarded_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    # issue 626: when this portal sitting was told to its library as a session of the member's (Grimmory)
    told_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class PlayOrigin(MediaBase):
    """Issue 682 — from where a play of the history was watched. The address itself is never stored: ``spot``
    is a keyed fingerprint of it (the same address, the same spot), whose city is in ``address_places``."""

    __tablename__ = "play_origins"
    __table_args__ = (
        CheckConstraint("network IN ('local', 'remote', 'relay', 'portal')", name="network"),
        Index("ix_play_origins_spot", "spot"),
    )

    service_id: Mapped[UUID] = mapped_column(primary_key=True)
    ref: Mapped[str] = mapped_column(String(200), primary_key=True)  # the play's, as ``activity.ref``
    network: Mapped[str] = mapped_column(String(8), nullable=False)
    spot: Mapped[str | None] = mapped_column(String(32), info=pii("activity"))
    at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class AddressPlace(MediaBase):
    """Issue 682 — roughly where a spot is: its internet provider's city, to a tenth of a degree."""

    __tablename__ = "address_places"

    spot: Mapped[str] = mapped_column(String(32), primary_key=True)
    city: Mapped[str | None] = mapped_column(String(80), info=pii("activity"))
    region: Mapped[str | None] = mapped_column(String(80))
    country: Mapped[str | None] = mapped_column(String(80))
    code: Mapped[str | None] = mapped_column(String(2))
    latitude: Mapped[float | None] = mapped_column(Float, info=pii("activity"))
    longitude: Mapped[float | None] = mapped_column(Float, info=pii("activity"))
    placed_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class OriginCursor(MediaBase):
    """Issue 682 — how far the plays ingested before ``play_origins`` existed were read again for it."""

    __tablename__ = "origin_cursors"

    service_id: Mapped[UUID] = mapped_column(primary_key=True)
    cursor: Mapped[str | None] = mapped_column(String(200))
    done_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class DeviceVerdict(MediaBase):
    """Issue 682 — what a member answered of a device that played with their account: theirs, or not."""

    __tablename__ = "device_verdicts"
    __table_args__ = (CheckConstraint("verdict IN ('mine', 'not_mine')", name="verdict"),)

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    device: Mapped[str] = mapped_column(String(32), primary_key=True)  # its key, from its name and platform
    verdict: Mapped[str] = mapped_column(String(8), nullable=False)
    at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class WatchSettled(MediaBase):
    """Issue 682 — an alert of « À surveiller » an administrator found harmless: never shown again."""

    __tablename__ = "watch_settled"

    key: Mapped[str] = mapped_column(String(160), primary_key=True)
    settled_by: Mapped[UUID | None] = mapped_column()
    at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class Measure(MediaBase):
    """Issue 684 — what an administrator decided about a member: a warning, a restriction (parts of the portal
    or services closed, fewer requests) or a ban; in force until ``ends_at`` or until lifted."""

    __tablename__ = "measures"
    __table_args__ = (
        CheckConstraint("kind IN ('warning', 'restriction', 'ban')", name="kind"),
        Index("ix_measures_user_id", "user_id", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    rule: Mapped[str | None] = mapped_column(String(200), info=pii("activity"))
    # the rules of the server it cites, as written that day: {number, title, text}
    rules: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
    message: Mapped[str] = mapped_column(
        String(2000), nullable=False, default="", info=pii("activity", tombstone="")
    )
    features: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    services: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    quota: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    channels: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    emailed: Mapped[bool | None] = mapped_column(Boolean)  # none: no e-mail was asked
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    created_by: Mapped[UUID | None] = mapped_column()
    ends_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    read_at: Mapped[datetime | None] = mapped_column(TZDateTime)  # « I understand »
    lifted_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    lifted_by: Mapped[UUID | None] = mapped_column()  # none: it ended by itself
    deleting: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # a ban: accounts deleted


class AccessCut(MediaBase):
    """Issue 684 — one account whose access to its service is (being) closed: what giving it back needs, and
    how the last attempt went."""

    __tablename__ = "access_cuts"
    __table_args__ = (
        CheckConstraint("state IN ('cutting', 'cut', 'restoring', 'restored', 'deleted')", name="state"),
        Index("ix_access_cuts_user_id", "user_id"),
    )

    service_id: Mapped[UUID] = mapped_column(primary_key=True)
    account: Mapped[str] = mapped_column(String(200), primary_key=True, info=pii("identifier"))
    user_id: Mapped[UUID] = mapped_column(nullable=False)
    state: Mapped[str] = mapped_column(String(12), nullable=False)
    locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # cut as for a ban
    needs_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, info=not_personal("whether a new password is to be given")
    )
    before: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, info=not_personal("the service's rights, no secret")
    )
    error: Mapped[str | None] = mapped_column(String(40))
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class QuotaHold(MediaBase):
    """Issue 684 — a member's own request limits on the request service, kept while a measure lowers them."""

    __tablename__ = "quota_holds"

    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    account: Mapped[str] = mapped_column(String(200), nullable=False, info=pii("identifier", tombstone=""))
    before: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    applied: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(String(40))


class ActivityCursor(MediaBase):
    """027 — where the history ingestion of one service stands: the backfill page cursor, then the
    incremental watermark (latest play seen)."""

    __tablename__ = "activity_cursors"
    __table_args__ = (CheckConstraint("mode IN ('backfill', 'incremental')", name="mode"),)

    service_id: Mapped[UUID] = mapped_column(primary_key=True)
    source: Mapped[str] = mapped_column(String(12), nullable=False)  # ``history`` or ``sessions``
    mode: Mapped[str] = mapped_column(String(12), nullable=False)
    cursor: Mapped[str | None] = mapped_column(String(200))
    watermark: Mapped[datetime | None] = mapped_column(TZDateTime)
    items: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    backfilled_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    last_run_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    last_error: Mapped[str | None] = mapped_column(String(300))


class ActivityDaily(MediaBase):
    """027 — precomputed per day, member and kind (rebuilt for the days that changed)."""

    __tablename__ = "activity_daily"
    __table_args__ = (Index("ix_activity_daily_user", "user_key", "day"),)

    day: Mapped[datetime] = mapped_column(TZDateTime, primary_key=True)  # midnight UTC of the day
    user_key: Mapped[UUID] = mapped_column(primary_key=True)  # the member, or the nil UUID when unknown
    kind: Mapped[str] = mapped_column(String(12), primary_key=True)
    plays: Mapped[int] = mapped_column(Integer, nullable=False)
    completed: Mapped[int] = mapped_column(Integer, nullable=False)
    seconds: Mapped[float] = mapped_column(Float, nullable=False)
    works: Mapped[int] = mapped_column(Integer, nullable=False)


class ActivityDirtyDay(MediaBase):
    """027 — days whose aggregates must be rebuilt (new rows, a linked account, a superseded source)."""

    __tablename__ = "activity_dirty_days"

    day: Mapped[datetime] = mapped_column(TZDateTime, primary_key=True)


class ObjectMetadata(MediaBase):
    """027 — what a metadata provider (TMDB…) knows about a film or a series: backdrop, cast, saga,
    budget, revenue… (``data`` follows ``MetadataRecord``); ``missing`` when the provider found nothing."""

    __tablename__ = "object_metadata"
    __table_args__ = (
        CheckConstraint("status IN ('found', 'missing', 'error')", name="status"),
        Index("ix_object_metadata_fetched", "status", "fetched_at"),
    )

    object_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.objects.id", ondelete="CASCADE"), primary_key=True
    )
    provider: Mapped[str] = mapped_column(String(64), nullable=False)  # the provider's service id
    status: Mapped[str] = mapped_column(String(8), nullable=False)
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    fetched_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class TaskProgress(MediaBase):
    """027 — live progress of a background task (history of one service, metadata enrichment), for the
    spinners and progress bars of the statistics sources panel."""

    __tablename__ = "task_progress"

    task: Mapped[str] = mapped_column(String(80), primary_key=True)  # ``history:<service>``, ``metadata``
    running_since: Mapped[datetime | None] = mapped_column(TZDateTime)
    done: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    total: Mapped[int | None] = mapped_column(BigInteger)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class WatchParty(MediaBase):
    """Spec 033: a watch party — people choosing together, by swiping, a film or a series of the libraries
    to watch at its screening time (when it closes). Its pool is drawn once, the same for everyone."""

    __tablename__ = "watch_parties"
    __table_args__ = (
        CheckConstraint("kind IN ('movie', 'series')", name="kind"),
        CheckConstraint("state IN ('open', 'closed', 'cancelled')", name="state"),
        CheckConstraint("deck_size BETWEEN 10 AND 100", name="deck_size"),
        CheckConstraint("rule_min IS NULL OR rule_min >= 2", name="rule_min"),
        Index("ix_watch_parties_due", "state", "screening_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_id)
    creator_id: Mapped[UUID] = mapped_column(nullable=False)
    kind: Mapped[str] = mapped_column(String(8), nullable=False)
    filters: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    deck_size: Mapped[int] = mapped_column(Integer, nullable=False)
    rule_min: Mapped[int | None] = mapped_column(Integer)
    screening_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    state: Mapped[str] = mapped_column(String(10), nullable=False, default="open")
    chosen_id: Mapped[UUID | None] = mapped_column(ForeignKey("media.objects.id", ondelete="SET NULL"))
    reminded: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    closed_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class WatchPartyMember(MediaBase):
    """Spec 033: who takes part — a member or a household profile (``via``: the member it came with)."""

    __tablename__ = "watch_party_members"
    __table_args__ = (
        CheckConstraint("state IN ('invited', 'joined', 'declined', 'left')", name="state"),
        Index("ix_watch_party_members_user", "user_id", "state"),
    )

    party_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.watch_parties.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    state: Mapped[str] = mapped_column(String(10), nullable=False)
    via: Mapped[UUID | None] = mapped_column()
    finished_at: Mapped[datetime | None] = mapped_column(TZDateTime)
    created_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)


class WatchPartyTitle(MediaBase):
    """Spec 033: a title of a party's pool — withdrawn when a participant's restrictions keep it from them,
    unavailable when it left the libraries, matched once it reached the party's rule (a match stays)."""

    __tablename__ = "watch_party_titles"

    party_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.watch_parties.id", ondelete="CASCADE"), primary_key=True
    )
    object_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.objects.id", ondelete="CASCADE"), primary_key=True
    )
    withdrawn: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    unavailable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    matched_at: Mapped[datetime | None] = mapped_column(TZDateTime)


class WatchPartyVote(MediaBase):
    """Spec 033: a participant's answer on a title of the pool — never shown to the others before it is a
    match or the party is closed."""

    __tablename__ = "watch_party_votes"
    __table_args__ = (Index("ix_watch_party_votes_last", "party_id", "user_id", "at"),)

    party_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.watch_parties.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[UUID] = mapped_column(primary_key=True)
    object_id: Mapped[UUID] = mapped_column(
        ForeignKey("media.objects.id", ondelete="CASCADE"), primary_key=True
    )
    liked: Mapped[bool] = mapped_column(Boolean, nullable=False)
    at: Mapped[datetime] = mapped_column(TZDateTime, nullable=False)
