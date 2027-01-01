"""``grimmory`` connector: Grimmory (BookLore fork), the books and audiobooks library (API v1).

* ``media.library`` (sync): every book — e-books (EPUB, PDF, comics, MOBI…) as ``book``, audiobooks as
  ``audiobook`` — with authors, categories, series, publisher, ISBN, page count and cover.
* ``media.activity_history``: the reading and listening sessions (start, end, time spent, progress).
  Grimmory only reveals the sessions of the signed-in account, so they belong to the account configured
  here; connect one service per reader to follow several. #385: Grimmory saves a sitting in pieces of a
  few minutes, all from its start — one activity per sitting; #386: its audio pieces tell no progress, the
  book's own (how far the account is, or read) is the latest sitting's.
* ``service.accounts``: Grimmory users (administrator account needed; otherwise the configured one).
* ``service.health_probe``: an authenticated round trip.
* ``media.audio`` (#20) and ``media.reading`` (#21): listening and reading in the portal (:mod:`.books`).
* ``media.member_access`` (issue 586): a member signs in once with their own Grimmory account; the portal
  keeps only the tokens Grimmory gives back (never the password) and reads and writes as them — their
  position, their own sessions (which Grimmory shows to their account only).

Authentication: a Grimmory username (configuration) and password (secret) exchanged for a short-lived
bearer token (``POST /api/v1/auth/login``), renewed before it expires or when refused.
"""

import re
import time
from collections.abc import AsyncIterator, Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from portalab.capabilities.connector_sdk import (
    CapabilityBinding,
    ServiceHandle,
    SourceRecord,
    SyncContext,
    SyncProgress,
)
from portalab.capabilities.health import HEALTH_PROBE
from portalab.capabilities.media import (
    ACCOUNTS,
    ACTIVITY_HISTORY,
    AUDIO,
    ITEM_LINKS,
    LIBRARY,
    MEMBER_ACCESS,
    PEOPLE,
    READING,
    ActivityPage,
    MemberGrant,
    PersonRecord,
    ServiceAccount,
    SourceActivity,
)
from portalab.capabilities.media.access import SERVICE_ACCESS
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.connectors.grimmory.books import Listening, Reading
from portalab.connectors.http_base import (
    LIBRARY_LISTING_BYTES,
    BaseConfig,
    HttpConnector,
    _Probe,
    binding,
    disk_size,
    parse_time,
    safe_id,
)

AUDIOBOOK = "AUDIOBOOK"
BOOKS_PER_PAGE = 20  # books whose sessions are read per activity page
SESSION_PAGE = 100
MARGIN_S = 30
# #385: Grimmory saves a listening sitting every few minutes; none for this long, the sitting is over
QUIET = timedelta(minutes=10)
RECENT = timedelta(days=30)  # #386: a sitting this old never earns anything: its book is not read again
PROGRESS_FORMATS = ("audiobook", "epub", "pdf", "cbx")


MEMBER_BOOKS = 50  # 586: a member's books read lately, whose sessions are read in one run


def expires_at(body: Any) -> float:
    """When a Grimmory access token expires (epoch seconds), however its answer tells it."""
    try:
        expires = float((body.get("expires") if isinstance(body, Mapping) else None) or 3600)
    except (TypeError, ValueError):
        expires = 3600.0
    if expires > 10**10:  # milliseconds since the epoch
        return expires / 1000
    if expires > 10**9:  # seconds since the epoch
        return expires
    return time.time() + max(60.0, expires)  # a lifetime in seconds


class GrimmoryConfig(BaseConfig):
    username: str = Field(min_length=1, max_length=128, title="Username")


def _content(body: Any) -> list[Mapping[str, Any]]:
    if isinstance(body, list):
        return [b for b in body if isinstance(b, Mapping)]
    if isinstance(body, Mapping) and isinstance(body.get("content"), list):
        return [b for b in body["content"] if isinstance(b, Mapping)]
    return []


def _meta(book: Mapping[str, Any]) -> Mapping[str, Any]:
    meta = book.get("metadata")
    return meta if isinstance(meta, Mapping) else {}


def book_type(book: Mapping[str, Any]) -> str:
    primary = book.get("primaryFile") or {}
    return str(
        (primary.get("bookType") if isinstance(primary, Mapping) else None) or book.get("bookType") or ""
    )


def kind_of(book: Mapping[str, Any]) -> str:
    return "audiobook" if book_type(book).upper() == AUDIOBOOK else "book"


def _names(values: Any) -> list[str]:
    out = []
    for value in values or []:
        name = value.get("name") if isinstance(value, Mapping) else value
        if isinstance(name, str) and name.strip():
            out.append(name.strip()[:200])
    return out


# issue 628: a description that only says there is none (« NONE », from a file's embedded metadata)
PLACEHOLDERS = frozenset({"none", "null", "nil", "n/a", "na", "-", "--", "unknown", "no description", "tbd"})


def _text(value: Any, limit: int) -> str | None:
    """A free text, or ``None`` when empty or a mere placeholder (issue 628)."""
    text = str(value or "").strip()
    return None if not text or text.casefold() in PLACEHOLDERS else text[:limit]


def _duration(meta: Mapping[str, Any]) -> float | None:
    """An audiobook's length in seconds (``audiobookMetadata.durationSeconds``)."""
    audio = meta.get("audiobookMetadata")
    seconds = audio.get("durationSeconds") if isinstance(audio, Mapping) else meta.get("audiobookDuration")
    return float(seconds) if isinstance(seconds, int | float) and seconds > 0 else None


def _rating(meta: Mapping[str, Any]) -> float | None:
    """#92: the readers' rating out of 10 — Grimmory's own, else Audible's, Hardcover's, Goodreads',
    Amazon's (all out of 5)."""
    for field in ("rating", "audibleRating", "hardcoverRating", "goodreadsRating", "amazonRating"):
        value = meta.get(field)
        if isinstance(value, int | float) and 0 < value <= 5:
            return round(float(value) * 2, 1)
    return None


def _size(book: Mapping[str, Any]) -> int | None:
    """Issue 682: what the book takes on the disk, all its formats together."""
    files = [book.get("primaryFile"), *(book.get("alternativeFormats") or [])]
    kilobytes = [f.get("fileSizeKb") for f in files if isinstance(f, Mapping)]
    return disk_size(sum(k for k in kilobytes if isinstance(k, int | float)) * 1024)


def map_book(book: Mapping[str, Any]) -> tuple[str, str, dict[str, Any]] | None:
    """A Grimmory book as ``(external id, kind, LibraryPayload)``; ``None`` without id or title."""
    meta = _meta(book)
    title = meta.get("title") or book.get("title")
    if book.get("id") is None or not title:
        return None
    published = parse_time(meta.get("publishedDate"))
    if published is not None and not 1800 <= published.year <= 2200:
        published = None  # a placeholder date (« 0101-01-01 ») never costs the book its place in the library
    ids = {
        scheme: str(meta[field])[:200]
        for scheme, field in (("isbn", "isbn13"), ("isbn10", "isbn10"))
        if meta.get(field)
    }
    if "isbn" not in ids and "isbn10" in ids:
        ids["isbn"] = ids["isbn10"]
    ids.pop("isbn10", None)
    for scheme, field in (
        ("openlibrary", "openlibraryId"),
        ("asin", "asin"),  # #92: an audiobook's Audible id
        ("hardcover", "hardcoverId"),
        ("goodreads", "goodreadsId"),
    ):
        value = meta.get(field) or (meta.get("openLibraryId") if field == "openlibraryId" else None)
        if value and " " not in str(value).strip():
            ids[scheme] = str(value).strip()[:200]
    authors = _names(meta.get("authors"))
    # Grimmory keeps one string: several readers (a full cast) are listed in it, « A, B; C » (issue 620)
    narrators = list(dict.fromkeys(_names(re.split(r"[;,]", str(meta.get("narrator") or "")))))
    people = authors + narrators
    subtitle = meta.get("subtitle")
    payload = {
        "title": str(title)[:500],
        "original_title": f"{title} — {subtitle}"[:500] if subtitle else None,
        "ids": ids,
        "year": published.year if published else None,
        "released": published.date().isoformat() if published else None,  # 027: « Recent releases »
        "overview": _text(meta.get("description"), 5000),
        "genres": _names(meta.get("categories"))[:30],
        "people": people[:50],
        "authors": authors[:20],  # #92: who wrote it and who reads it, told apart (« by … », « read by … »)
        "narrators": narrators[:10],
        "language": (str(meta.get("language"))[:16] if meta.get("language") else None),
        "pages": int(meta["pageCount"]) if str(meta.get("pageCount") or "").isdigit() else None,
        "duration_s": _duration(meta),
        "rating": _rating(meta),
        # an audiobook's cover is served apart (027): ``a-<id>`` names it
        "image": f"a-{book['id']}" if kind_of(book) == "audiobook" else str(book["id"]),
        "series": (str(meta.get("seriesName"))[:200] if meta.get("seriesName") else None),
        "series_position": meta.get("seriesNumber"),
        "size": _size(book),
        "publisher": (str(meta.get("publisher"))[:200] if meta.get("publisher") else None),
        "tags": list(dict.fromkeys(_names(meta.get("moods")) + _names(meta.get("tags"))))[:40],
    }
    return safe_id(book["id"]), kind_of(book), payload


def map_session(session: Mapping[str, Any], book: Mapping[str, Any], user: str) -> SourceActivity | None:
    started = parse_time(session.get("startTime"))
    if started is None or session.get("id") is None:
        return None
    ended = parse_time(session.get("endTime"))
    duration = session.get("durationSeconds")
    if duration is None and ended is not None:
        duration = (ended - started).total_seconds()
    end_progress = session.get("endProgress")
    progress = float(end_progress) if isinstance(end_progress, int | float) else None
    if progress is not None and progress > 1:
        progress = progress / 100  # Grimmory reports percentages
    mapped = map_book(book)
    if str(session.get("bookType") or "").upper() == AUDIOBOOK:
        kind = "audiobook"
    else:
        kind = mapped[1] if mapped else "book"
    meta = _meta(book)
    authors = _names(meta.get("authors"))
    return SourceActivity(
        ref=str(session["id"]),
        external_user_id=user,
        kind=kind,
        title=str(meta.get("title") or session.get("bookTitle") or book.get("title") or "?")[:500],
        started_at=started,
        stopped_at=ended,
        watched_s=max(0.0, float(duration or 0)),
        progress=min(1.0, max(0.0, progress)) if progress is not None else None,
        item_external_id=str(book.get("id")),
        parent_title=authors[0] if authors else None,
        ids=mapped[2]["ids"] if mapped else {},
        year=mapped[2].get("year") if mapped else None,
        family=None,
        priority=10,
    )


def book_progress(book: Mapping[str, Any]) -> float | None:
    """#386: how far the account is in the book (0..1), as Grimmory keeps it — read: the end."""
    if str(book.get("readStatus") or "").upper() == "READ":
        return 1.0
    shares = []
    for name in PROGRESS_FORMATS:
        progress = book.get(f"{name}Progress")
        value = progress.get("percentage") if isinstance(progress, Mapping) else None
        if isinstance(value, int | float):
            shares.append(min(1.0, max(0.0, float(value) / 100)))
    return max(shares) if shares else None


def knows_progress(book: Mapping[str, Any]) -> bool:
    return "readStatus" in book or any(f"{name}Progress" in book for name in PROGRESS_FORMATS)


def sittings(
    sessions: Sequence[Mapping[str, Any]],
    book: Mapping[str, Any],
    user: str,
    now: datetime,
    progress: float | None = None,
) -> list[SourceActivity]:
    """#385: the book's sessions as sittings — Grimmory's pieces of one sitting (same start) as one activity:
    the first piece's ref (it stays as the sitting grows), the minutes added up, the last piece's end and
    progress. A sitting whose last piece is under ``QUIET`` old goes on: not ended yet. #386: the latest
    sitting reaches at least ``progress``, the book's own."""
    groups: dict[datetime, list[SourceActivity]] = {}
    for session in sessions:
        piece = map_session(session, book, user)
        if piece is not None:
            groups.setdefault(piece.started_at, []).append(piece)
    out: list[SourceActivity] = []
    for pieces in groups.values():
        pieces.sort(key=lambda p: p.stopped_at or p.started_at)
        first = min(pieces, key=lambda p: (len(p.ref), p.ref))  # the earliest piece: the lowest id
        reached = [p.progress for p in pieces if p.progress is not None]
        ended = pieces[-1].stopped_at
        out.append(
            replace(
                first,
                stopped_at=None if ended is not None and now - ended < QUIET else ended,
                watched_s=sum(p.watched_s for p in pieces),
                progress=reached[-1] if reached else None,
            )
        )
    out.sort(key=lambda a: a.started_at)
    if out and progress is not None:
        latest = out[-1]
        if latest.progress is None or latest.progress < progress:
            out[-1] = replace(latest, progress=progress)
    return out


def window(
    found: Sequence[SourceActivity], since: datetime | None, progress: float | None
) -> list[SourceActivity]:
    """The sittings since the last run — those that ended (or go on) since: issue 626, a long sitting told by
    another portal once it was over began well before. A book moved on without a sitting of its own (finished
    in another portal, marked read in Grimmory) gives its progress to its latest sitting, older than the run:
    that one is sent again (same ref, its progress updated) — else the portal's « Continue » keeps a book
    already read."""
    if since is None:
        return list(found)
    out = [a for a in found if a.started_at >= since or a.stopped_at is None or a.stopped_at >= since]
    if progress is not None and found and found[-1] not in out and found[-1].progress == progress:
        out.insert(0, found[-1])
    return out


class GrimmoryConnector(HttpConnector):
    key = "grimmory"
    name = "Grimmory"
    description = "Your books and audiobooks library, and the reading and listening sessions."
    icon = "book"
    category = "books"
    config_schema: type[BaseModel] = GrimmoryConfig
    secret_fields: frozenset[str] = frozenset({"password"})
    provides: Sequence[CapabilityBinding] = (
        binding(LIBRARY, syncable=True),
        binding(ACTIVITY_HISTORY, driven=True),
        binding(ACCOUNTS),
        binding(SERVICE_ACCESS),  # issue 684
        binding(HEALTH_PROBE),
        binding(ITEM_LINKS),
        binding(AUDIO),
        binding(READING),
        binding(PEOPLE),
        binding(MEMBER_ACCESS),
    )
    status_path = "/api/v1/libraries"
    complete_listing = True  # #635: every sync lists the whole library
    public_path = "/api/v1/healthcheck"

    def __init__(self) -> None:
        self._tokens: dict[UUID, tuple[str, float]] = {}
        self._self_ids: dict[UUID, str] = {}

    # --- authentication -------------------------------------------------------------------------------
    def auth_headers(self, service: ServiceHandle) -> dict[str, str]:
        token = self._tokens.get(service.service_id)
        return {"Authorization": f"Bearer {token[0]}"} if token else {}

    async def _login(self, service: ServiceHandle) -> None:
        self._tokens.pop(service.service_id, None)
        body = await super().request(
            service,
            "POST",
            "/api/v1/auth/login",
            json_body={
                "username": service.config.get("username", ""),
                "password": service.secrets.get("password", ""),
            },
        )
        token = body.get("accessToken") if isinstance(body, Mapping) else None
        if not token:
            raise ProviderAuthError("Grimmory refused the credentials")
        self._tokens[service.service_id] = (str(token), expires_at(body))

    async def _ensure(self, service: ServiceHandle) -> None:
        token = self._tokens.get(service.service_id)
        if token is None or time.time() > token[1] - MARGIN_S:
            await self._login(service)

    async def request(
        self,
        service: ServiceHandle,
        method: str,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
        json_body: Any = None,
        headers: Mapping[str, str] | None = None,
        max_bytes: int | None = None,
    ) -> Any:
        await self._ensure(service)
        call = {"params": params, "json_body": json_body, "headers": headers, "max_bytes": max_bytes}
        try:
            return await super().request(service, method, path, **call)
        except ProviderAuthError:
            await self._login(service)  # the token may have been revoked: one fresh attempt
            return await super().request(service, method, path, **call)

    async def member_request(
        self,
        service: ServiceHandle,
        token: str,
        method: str,
        path: str,
        *,
        params: Mapping[str, Any] | None = None,
        json_body: Any = None,
        max_bytes: int | None = None,
    ) -> Any:
        """586: a call as a member, with their own access token (never the service's account)."""
        return await HttpConnector.request(
            self,
            service,
            method,
            path,
            params=params,
            json_body=json_body,
            headers={"Authorization": f"Bearer {token}"},
            max_bytes=max_bytes,
        )

    async def get_bytes(self, service: ServiceHandle, path: str, **params: Any) -> bytes:
        await self._ensure(service)
        try:
            return await super().get_bytes(service, path, **params)
        except ProviderAuthError:
            await self._login(service)
            return await super().get_bytes(service, path, **params)

    def describe(self, status: Any) -> str:
        if not isinstance(status, list):
            raise InvalidPayload("not a Grimmory library list")
        return f"Grimmory ({len(status)} libraries)"

    def looks_like_us(self, public: Any) -> bool:
        return isinstance(public, Mapping) and ("status" in public or "version" in public)

    # --- library --------------------------------------------------------------------------------------
    async def books(self, service: ServiceHandle, token: str | None = None) -> list[Mapping[str, Any]]:
        """Every book — as the service's account, or as a member (586: ``token``, the books they may open,
        with their own last reading)."""
        # #92: the descriptions too (Grimmory leaves them out of its list otherwise)
        params = {"stripForListView": "false", "withDescription": "true"}
        if token:
            return _content(
                await self.member_request(
                    service, token, "GET", "/api/v1/books", params=params, max_bytes=LIBRARY_LISTING_BYTES
                )
            )
        return _content(
            await self.request(
                service, "GET", "/api/v1/books", params=params, max_bytes=LIBRARY_LISTING_BYTES
            )
        )

    async def _audiobook_length(self, service: ServiceHandle, book_id: str) -> float | None:
        """The whole audiobook's length, every file together (``/api/v1/audiobooks/{id}/info``)."""
        try:
            info = await self.get_json(service, f"/api/v1/audiobooks/{book_id}/info")
        except (ConnectionError, InvalidPayload):
            return None
        total = info.get("durationMs") if isinstance(info, Mapping) else None
        return round(float(total) / 1000, 1) if isinstance(total, int | float) and total > 0 else None

    async def sync(
        self, ctx: SyncContext, cursor: Mapping[str, Any] | None
    ) -> AsyncIterator[SourceRecord | SyncProgress]:
        count = 0
        unmapped: list[str] = []
        books = await self.books(ctx.service)
        yield SyncProgress(cursor={}, total=len(books))
        for book in books:
            mapped = map_book(book)
            if mapped is None:
                if book.get("id") is not None:
                    unmapped.append(safe_id(book["id"]))  # still in Grimmory: never taken for removed
                continue
            external_id, kind, payload = mapped
            if kind == "audiobook":
                # #92: an audiobook in several files — Grimmory's metadata tells the first file's length only
                total = await self._audiobook_length(ctx.service, external_id)
                if total:
                    payload["duration_s"] = total
            observed = parse_time(book.get("addedOn") or book.get("addedAt"))
            yield self.record(ctx.service, external_id, kind, payload, observed)
            count += 1
        yield SyncProgress(cursor={"items": count}, present=tuple(unmapped))

    async def self_id(self, service: ServiceHandle) -> str:
        """The Grimmory id of the configured account (its sessions are the ones Grimmory reveals)."""
        known = self._self_ids.get(service.service_id)
        if known:
            return known
        username = str(service.config.get("username", ""))
        found = f"user:{username}"
        try:
            for user in _content(await self.get_json(service, "/api/v1/users")):
                if str(user.get("username", "")).lower() == username.lower() and user.get("id") is not None:
                    found = str(user["id"])
                    break
        except (ProviderAuthError, InvalidPayload, ConnectionError):
            pass  # not an administrator: the account is named by its username
        self._self_ids[service.service_id] = found
        return found

    def provider(self, capability: str, service: ServiceHandle) -> Any:
        if capability == LIBRARY:
            return _Covers(self, service)
        if capability == ACTIVITY_HISTORY:
            return _Sessions(self, service)
        if capability == SERVICE_ACCESS:
            from portalab.connectors.grimmory.access import GrimmoryAccess

            return GrimmoryAccess(self, service)
        if capability == ACCOUNTS:
            return _Accounts(self, service)
        if capability == HEALTH_PROBE:
            return _Probe(self, service)
        if capability == ITEM_LINKS:
            return _Links()
        if capability == AUDIO:
            return Listening(self, service)
        if capability == PEOPLE:
            return _Authors(self, service)
        if capability == READING:
            return Reading(self, service)
        if capability == MEMBER_ACCESS:
            return _Members(self, service)
        return None


class _Links:
    """027: a book's page in Grimmory — ``/book/<id>?tab=view``."""

    async def item_path(self, external_id: str, kind: str) -> str | None:
        return f"/book/{safe_id(external_id)}?tab=view"


class _Covers:
    def __init__(self, connector: GrimmoryConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def fetch_image(self, ref: str) -> bytes:
        if ref.startswith("a-"):  # an audiobook (027): its own cover endpoint
            return await self.connector.get_bytes(
                self.service, f"/api/v1/media/book/{safe_id(ref[2:])}/audiobook-cover"
            )
        return await self.connector.get_bytes(self.service, f"/api/v1/media/book/{safe_id(ref)}/cover")


class _Sessions:
    """Sessions are listed per book: the backfill walks every book (a page of books per call); then only
    the books read since the last run when Grimmory tells when a book was last read."""

    def __init__(
        self, connector: GrimmoryConnector, service: ServiceHandle, token: str | None = None
    ) -> None:
        self.connector, self.service, self.token = connector, service, token

    async def _get(self, path: str, **params: Any) -> Any:
        """As the service's account — or as the member whose sessions these are (586)."""
        if self.token:
            return await self.connector.member_request(self.service, self.token, "GET", path, params=params)
        return await self.connector.get_json(self.service, path, **params)

    async def _sessions(self, book_id: str) -> list[Mapping[str, Any]]:
        out: list[Mapping[str, Any]] = []
        for page in range(50):
            rows = _content(
                await self._get(f"/api/v1/reading-sessions/book/{book_id}", page=page, size=SESSION_PAGE)
            )
            out.extend(rows)
            if len(rows) < SESSION_PAGE:
                break
        return out

    async def _progress(
        self, book: Mapping[str, Any], sessions: Sequence[Mapping[str, Any]], now: datetime
    ) -> float | None:
        """#386: the book's progress — from the list, else the book itself when it was read lately."""
        if knows_progress(book) or not sessions:
            return book_progress(book)
        times = [parse_time(s.get("endTime")) or parse_time(s.get("startTime")) for s in sessions]
        last = max((t for t in times if t is not None), default=None)
        if last is None or now - last > RECENT:
            return None
        try:
            full = await self._get(f"/api/v1/books/{safe_id(book['id'])}")
        except (ConnectionError, InvalidPayload, ProviderNotFound):
            return None
        return book_progress(full) if isinstance(full, Mapping) else None

    async def history(self, *, since: datetime | None, cursor: str | None) -> ActivityPage:
        books = sorted(await self.connector.books(self.service), key=lambda b: str(b.get("id")))
        if since is not None:
            read = [b for b in books if parse_time(b.get("lastReadTime")) is not None]
            if read:  # Grimmory tells when each book was last read: only those since the last run
                books = [b for b in read if (parse_time(b.get("lastReadTime")) or since) >= since]
        start = int(cursor) if cursor and cursor.isdigit() else 0
        user = await self.connector.self_id(self.service)
        items: list[SourceActivity] = []
        now = datetime.now(UTC)
        for book in books[start : start + BOOKS_PER_PAGE]:
            if book.get("id") is None:
                continue
            sessions = await self._sessions(safe_id(book["id"]))
            progress = await self._progress(book, sessions, now)
            items.extend(window(sittings(sessions, book, user, now, progress), since, progress))
        end = start + BOOKS_PER_PAGE
        return ActivityPage(
            items=items,
            cursor=str(end) if end < len(books) else None,
            total=len(books),  # progress counts books: sessions are read book by book
            position=min(end, len(books)),
        )

    async def member(self, account: str, since: datetime | None) -> list[SourceActivity]:
        """586: a member's own sittings — the books they read (Grimmory tells when each one was last read by
        them), at most :data:`MEMBER_BOOKS` a run, the most recently read first."""
        read = [
            (when, b)
            for b in await self.connector.books(self.service, self.token)
            if b.get("id") is not None and (when := parse_time(b.get("lastReadTime"))) is not None
        ]
        if since is not None:
            read = [(when, b) for when, b in read if when >= since]
        read.sort(key=lambda pair: pair[0], reverse=True)
        items: list[SourceActivity] = []
        now = datetime.now(UTC)
        for _, book in read[:MEMBER_BOOKS]:
            sessions = await self._sessions(safe_id(book["id"]))
            progress = await self._progress(book, sessions, now)
            items.extend(window(sittings(sessions, book, account, now, progress), since, progress))
        return items


class _Members:
    """586: a member's own access — signed in once (the password goes to Grimmory, never kept), then the
    tokens Grimmory gives back (``/api/v1/auth/login``, ``/api/v1/auth/refresh``)."""

    def __init__(self, connector: GrimmoryConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _grant(self, body: Any) -> MemberGrant:
        token = body.get("accessToken") if isinstance(body, Mapping) else None
        if not token:
            raise ProviderAuthError("Grimmory refused this account")
        me = await self.connector.member_request(self.service, str(token), "GET", "/api/v1/users/me")
        if not isinstance(me, Mapping) or me.get("id") is None:
            raise InvalidPayload("Grimmory did not say who this account is")
        refresh = body.get("refreshToken")
        return MemberGrant(
            account=str(me["id"]),
            username=str(me.get("username") or "")[:128] or None,
            access_token=str(token),
            access_expires_at=datetime.fromtimestamp(expires_at(body), UTC),
            refresh_token=str(refresh) if refresh else None,
        )

    async def sign_in(self, username: str, password: str) -> MemberGrant:
        body = await HttpConnector.request(
            self.connector,
            self.service,
            "POST",
            "/api/v1/auth/login",
            json_body={"username": username, "password": password},
        )
        return await self._grant(body)

    async def refresh(self, refresh_token: str) -> MemberGrant:
        body = await HttpConnector.request(
            self.connector,
            self.service,
            "POST",
            "/api/v1/auth/refresh",
            json_body={"refreshToken": refresh_token},
        )
        return await self._grant(body)

    async def is_service_account(self, account: str) -> bool:
        return account == await self.connector.self_id(self.service)

    async def sessions(self, access_token: str, account: str, since: datetime | None) -> list[SourceActivity]:
        return await _Sessions(self.connector, self.service, access_token).member(account, since)


class _Accounts:
    def __init__(self, connector: GrimmoryConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def list_accounts(self) -> Sequence[ServiceAccount]:
        try:
            users = _content(await self.connector.get_json(self.service, "/api/v1/users"))
        except ProviderAuthError:
            users = []
        if not users:  # not an administrator: only the configured account is known
            username = str(self.service.config.get("username", ""))
            return [ServiceAccount(await self.connector.self_id(self.service), username, username)]
        return [
            ServiceAccount(
                external_id=str(u["id"]),
                username=u.get("username") or None,
                display_name=u.get("name") or u.get("username") or None,
                email=u.get("email") or None,
            )
            for u in users
            if u.get("id") is not None
        ]


class _Authors:
    """#92: an author as Grimmory knows them — their description and photo — found by name."""

    def __init__(self, connector: GrimmoryConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def person(self, name: str, ids: Mapping[str, str], language: str) -> PersonRecord | None:
        text = " ".join(name.split())[:200]
        if not text:
            return None
        try:
            author = await self.connector.get_json(self.service, "/api/v1/authors/by-name", name=text)
        except (ConnectionError, InvalidPayload):
            return None  # no author by that name
        if not isinstance(author, Mapping) or author.get("id") is None:
            return None
        ref = safe_id(author["id"])
        try:  # a photo only when Grimmory has one (it answers 404 otherwise)
            photo = bool(
                await self.connector.get_bytes(self.service, f"/api/v1/media/author/{ref}/thumbnail")
            )
        except (ConnectionError, InvalidPayload):
            photo = False
        return PersonRecord(
            ids={"grimmory": str(author["id"])[:40]},
            name=str(author.get("name") or text)[:200],
            biography=(str(author.get("description") or "")[:6000]) or None,
            known_for="Writing",
            portrait=ref if photo else None,
        )

    async def portrait(self, ref: str, size: str) -> bytes:
        return await self.connector.get_bytes(self.service, f"/api/v1/media/author/{safe_id(ref)}/photo")
