"""Media capability catalog (spec 024 R5, contracts/media-contracts.md), implemented by connectors.

* ``media.library`` (sync only): connectors yield ``SourceRecord(kind=<media type>, external_id, payload)``
  whose payload follows :class:`LibraryPayload`; Media's ``RecordSink`` ingests them. The per-service
  provider only serves images (``fetch_image``) so no source URL or token ever reaches a client.
* ``media.playback`` (live): what is playing now and recent history on one service.
* ``request.service`` (live + sync): submit/track requests; sync yields :class:`RequestPayload` records.
* ``service.accounts`` (027): the accounts of one service, matched with portal members.
* ``media.activity_history`` (027): the full play/read history of one service, paged — backfilled once,
  then followed incrementally; sources reporting the same plays (Plex and Tautulli) share a ``family``
  so the portal keeps one row per play, from the richest source.
* ``media.calendar`` (027): upcoming releases (Radarr, Sonarr…).
* ``media.downloads`` (027): what a download manager is fetching or importing now (Radarr, Sonarr queues).
* ``media.metadata`` (027): a metadata provider (TMDB…) enriching catalog objects — backdrop, cast,
  collection, budget, revenue, genres… — and serving its images.
* ``media.streaming`` (027, #2): play a title inside the portal, the service deciding between direct
  stream and transcoding (Plex's universal transcoder) — HLS relayed by the portal, so no service address
  or token ever reaches a browser; played as the member's own account on the service.
* ``media.audio`` (#20): listen to an audiobook in the portal — its chapters and files, its audio relayed
  by the portal with byte ranges (seeking), the member's position written back to the service.
* ``media.reading`` (#21): read a book in the portal — its formats (EPUB, PDF, comic book archive), the
  file or the pages relayed by the portal, the reading position written back to the service.

Providers are bound to one service (``instance_ref`` = the service id) and are usually wrapped by the 001
isolation guard, so calls may return a :class:`~portalab.capabilities.results.CapabilityResult`;
:func:`unwrap` turns that into a value or :class:`SourceUnavailable`. No provider-specific code lives in
the core: a Plex, Jellyfin or Sonarr connector only maps its API onto these shapes.
"""

import re
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Literal, Protocol, runtime_checkable
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from portalab.capabilities.media.access import SERVICE_ACCESS, ServiceAccess
from portalab.capabilities.media.cleanup_rules import CleanupReason
from portalab.capabilities.media.playing import (
    PLAYBACK_DETAILS,
    PLAYED_DETAILS,
    PlaybackDetails,
    PlayedDetails,
)
from portalab.capabilities.media.watch import WATCH_ALERTS, WatchAlerts
from portalab.capabilities.registry import CapabilitySpec
from portalab.capabilities.results import CapabilityResult, ProviderNotFound

LIBRARY = "media.library"
PLAYBACK = "media.playback"
PLAYBACK_CONTROL = "media.playback_control"  # issue 671: an administrator stops a play on its media server
REQUESTS = "request.service"
ACCOUNTS = "service.accounts"
ACTIVITY_HISTORY = "media.activity_history"
CALENDAR = "media.calendar"
METADATA = "media.metadata"
DOWNLOADS = "media.downloads"
ACQUISITION = "media.acquisition"  # 027: what a download manager knows of one title (Radarr, Sonarr)
# #103: the name the portal's own player gives itself to a media server — its sessions there are the portal's
PORTAL_PLAYER = "Portalab"
DOWNLOAD_CLIENTS = "media.download_clients"  # 027: torrent clients (qBittorrent, Deluge)
ITEM_LINKS = "media.item_links"  # 027: where a title opens in its service (Plex, Jellyfin, Grimmory…)
TECHNICAL = "media.technical"  # #354: a title's files and streams in its media server (the team's sheet)
STREAMING = "media.streaming"  # 027 (#2): the portal's own player, fed by the service's transcoder
AUDIO = "media.audio"  # #20: audiobooks (then music) played in the portal, relayed with byte ranges
READING = "media.reading"  # #21: books read in the portal (EPUB, PDF, comic book archives)
MEMBER_ACCESS = "media.member_access"  # issue 586: a member's own sign-in to a library (Grimmory)
RADIO = "media.radio"  # issue 168: a radio station of the homelab — listen, see what plays, ask for a song
CLEANUP = "media.cleanup"  # #57: titles a cleanup tool will delete, and keeping one (Maintainerr)
IMAGE_SEARCH = "media.image_search"  # issue 229: images found on the web (a self-hosted SearXNG)
ARTWORK = "media.artwork"  # issue 229: a work's artwork from an art site (fanart.tv): backgrounds, clearart…
VIDEO_FRAMES = "media.video_frames"  # issue 230: still images taken from a title's own video file
EXTRA_FILES = "media.extra_files"  # issue 667: a title's own trailers as files a browser plays
THEMES = "media.themes"  # issue 265: a series' theme music, from its media server (the blind test)
CHARACTERS = "media.characters"  # issue 231: each role's own image, made by a community database (TheTVDB)
REQUEST_QUOTAS = "request.quotas"  # #3: each account's request limits on the request service (Seerr)
REQUEST_DISCOVERY = "request.discovery"  # #4: titles one can ask for — search, shelves, details (Seerr)
PEOPLE = "media.people"  # #92: what a service knows of a person — biography, portrait, filmography
BOOK_SERIES = "media.book_series"  # issue 362: a book series' volumes, from a book database (Hardcover)
GAME_DATABASE = "media.game_database"  # #368: a franchise's games and a game's sheet, from a game database
EXTRAS = "media.extras"  # issue 465: a title's videos (trailers, featurettes…) and extra pictures
CHARTS = "media.charts"  # issue 549: what is trending, popular, timeless or in season, from a database
ISSUES = "request.issues"  # #619: the problems members report on a title in the request service (Seerr)
ISSUE_BRIDGE = "media.issue_bridge"  # #619: a title's ids and a member's account there, for those reports
LIVE_TV = "media.livetv"  # issue 553: the media server's live TV channels, their guide and their streams
ACTIVITY_KINDS: tuple[str, ...] = (
    "movie",
    "episode",
    "live",
    "track",
    "book",
    "audiobook",
    "game",  # #190: a game played (RomM)
    "radio",  # #283: a sitting at the radio's stream (counted by the server)
    "other",
)

PlaybackState = Literal["playing", "paused", "buffering", "stopped"]
RequestState = Literal["pending", "approved", "declined", "processing", "available", "failed", "cancelled"]
REQUEST_STATES: tuple[str, ...] = (
    "pending",
    "approved",
    "declined",
    "processing",
    "available",
    "failed",
    "cancelled",
)
ID_SCHEMES = (
    "tmdb",
    "imdb",
    "tvdb",
    "isbn",
    "igdb",
    "musicbrainz",
    "anilist",
    "openlibrary",
    "asin",  # #92: books and audiobooks (Audible, Amazon), Hardcover, Goodreads
    "hardcover",
    "goodreads",
)


class SourceUnavailable(Exception):
    """A per-service provider did not answer (outage, timeout, auth, invalid payload)."""

    def __init__(self, state: str = "unavailable") -> None:
        super().__init__(state)
        self.state = state


class SourceQuotaExceeded(Exception):
    """#3: the request service refused a request: the account's quota is used up."""


class SourceDuplicate(Exception):
    """#4: the request service already has this title requested (or available)."""


class SourceRefused(Exception):
    """#4: the request service refused the request (the account may not ask for this — 4K, a kind…)."""


def unwrap(value: Any) -> Any:
    if isinstance(value, CapabilityResult):
        if not value.has_data:
            raise SourceUnavailable(value.state)
        return value.value  # type: ignore[attr-defined]
    return value


def not_found(exc: BaseException) -> bool:
    """Issue 602: a definite « nothing there » (as opposed to a service that could not answer)."""
    return isinstance(exc, ProviderNotFound) or getattr(exc, "state", None) == "not_found"


def failure_reason(exc: BaseException) -> str:
    """A short, secret-free word for a provider failure (its result state, else the error's type)."""
    return str(getattr(exc, "state", "") or type(exc).__name__)


class PlayTime(BaseModel):
    """#351: how long a game takes to play in one style (HowLongToBeat, through RomM), and how many players
    told it."""

    model_config = ConfigDict(extra="ignore")

    seconds: float = Field(gt=0, le=36_000_000)
    players: int | None = Field(default=None, ge=0)


PLAY_STYLES = ("main_story", "main_plus_extra", "completionist", "all_styles")
PlayStyle = Literal["main_story", "main_plus_extra", "completionist", "all_styles"]


class LibraryPayload(BaseModel):
    """Payload of a ``media.library`` record (strong ids anchor identity; everything else is metadata)."""

    model_config = ConfigDict(extra="ignore")

    title: str = Field(min_length=1, max_length=500)
    original_title: str | None = Field(default=None, max_length=500)
    ids: dict[str, str] = Field(default_factory=dict)
    parent: str | None = Field(default=None, max_length=200)  # external id of the parent item
    position: int | None = None  # season/episode/track number within the parent
    year: int | None = Field(default=None, ge=1800, le=2200)
    overview: str | None = Field(default=None, max_length=5000)
    genres: list[str] = Field(default_factory=list, max_length=30)
    people: list[str] = Field(default_factory=list, max_length=50)
    # #92: who wrote a book, who reads it, who directed a film — found by the search, named in its results
    authors: list[str] = Field(default_factory=list, max_length=20)
    narrators: list[str] = Field(default_factory=list, max_length=10)
    directors: list[str] = Field(default_factory=list, max_length=10)
    rating: float | None = Field(default=None, ge=0, le=10)  # #92: the readers' or viewers' rating, out of 10
    language: str | None = Field(default=None, max_length=16)
    duration_s: float | None = Field(default=None, ge=0)
    pages: int | None = Field(default=None, ge=0)
    image: str | None = Field(default=None, max_length=300)  # opaque ref fetched through the provider
    available: bool = True
    # 027: release date (a film's, a book's) or air date (an episode's), for « Recent releases »
    released: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    # 027: a book's series and publisher (Grimmory)
    series: str | None = Field(default=None, max_length=200)
    series_position: float | None = Field(default=None, ge=0, le=100_000)
    publisher: str | None = Field(default=None, max_length=200)
    tags: list[str] = Field(default_factory=list, max_length=40)  # moods and themes (Grimmory)
    # 027: the video file's resolution (``4k``, ``1080p``, ``720p``, ``sd``) — statistics' quality fallback
    resolution: str | None = Field(default=None, pattern=r"^(4k|1080p|720p|sd)$")
    # 032: the media server's age rating (Plex ``contentRating``, Jellyfin ``OfficialRating``: « fr/12 »)
    content_rating: str | None = Field(default=None, max_length=40)
    # 027: which copy this item is when a service holds several of one title (a game per platform/region)
    variant: str | None = Field(default=None, max_length=200)
    platform: str | None = Field(default=None, max_length=120)  # 027: a game's console or system
    # issue 682: what it takes on the disk, in bytes (a series': all its episodes)
    size: int | None = Field(default=None, ge=0, le=10**16)
    # #351: how long a game takes, by play style (its main story is its ``duration_s``)
    play_times: dict[PlayStyle, PlayTime] = Field(default_factory=dict)


class RequestPayload(BaseModel):
    """Payload of a ``request.service`` sync record (``external_id`` = the source request id)."""

    model_config = ConfigDict(extra="ignore")

    title: str = Field(min_length=1, max_length=500)
    kind: str = Field(min_length=1, max_length=40)
    ids: dict[str, str] = Field(default_factory=dict)
    state: RequestState = "pending"
    source_state: str = Field(default="", max_length=60)
    requester: str | None = Field(default=None, max_length=200)  # external user id on the service
    available_at: datetime | None = None  # 027: when the media became available (time to availability)
    # #378: the library's title the source found for it (a book, a game: no strong id to find it by)
    object_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class SourcePlayback:
    session_key: str
    state: PlaybackState
    kind: str
    title: str
    external_user_id: str | None = None
    item_external_id: str | None = None
    ids: Mapping[str, str] = field(default_factory=dict)
    position_s: float = 0.0
    duration_s: float | None = None
    device: str | None = None
    # #47: what the source calls it beyond the title — the episode under a series, and the channel of a
    # live TV programme (``kind`` is then ``live``), for sessions the library cannot resolve
    subtitle: str | None = None
    channel: str | None = None


@dataclass(frozen=True, slots=True)
class SourceHistoryItem:
    external_user_id: str
    kind: str
    title: str
    occurred_at: datetime
    position_s: float
    duration_s: float | None = None
    item_external_id: str | None = None
    ids: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class SourceRequest:
    external_request_id: str
    state: RequestState
    source_state: str = ""


@runtime_checkable
class MediaLibrary(Protocol):
    async def fetch_image(self, ref: str) -> bytes: ...


@runtime_checkable
class MediaPlayback(Protocol):
    async def now_playing(self) -> Sequence[SourcePlayback]: ...

    async def recent_history(self, since: datetime) -> Sequence[SourceHistoryItem]: ...


@runtime_checkable
class PlaybackControl(Protocol):
    """Issue 671: stop what plays on a media server (its live sessions, as ``now_playing`` tells them)."""

    async def stop(self, session_key: str, reason: str) -> bool:
        """The session ends, its viewer reading ``reason`` when their player shows it; ``False`` when the
        server does not let it (Plex: without a Plex Pass). ``ProviderNotFound``: it is over already."""
        ...


@runtime_checkable
class RequestService(Protocol):
    async def submit(
        self,
        ids: Mapping[str, str],
        kind: str,
        title: str,
        requester: str | None,
        **options: Any,
    ) -> SourceRequest:
        """``options`` (#3, #4), given only when used: ``seasons`` (the season numbers of a series; all by
        default), ``is4k`` and ``bypass_quota`` (a request paid with a unit bought in the shop: it must not
        count against — nor be refused by — the account's quota on the service). #378: what a member told of
        a title no catalog finds it by — ``creators``, ``year``, ``details`` (edition, language…), ``note``.
        A service may tell the kinds of titles it takes (``kinds()``); a film's or a series' else."""
        ...

    async def status(self, external_request_id: str) -> SourceRequest: ...


IssueKind = Literal["video", "audio", "subtitles", "other"]
ISSUE_KINDS: tuple[str, ...] = ("video", "audio", "subtitles", "other")


@dataclass(frozen=True, slots=True)
class ExternalIssueComment:
    """#619: one message on a reported problem — who wrote it there (their account and name) and when."""

    external_id: str
    author: str | None
    author_name: str
    message: str
    created_at: datetime


@dataclass(frozen=True, slots=True)
class ExternalIssue:
    """#619: a problem a member reported on a title in the request service — the title by its ids (``kind``:
    ``movie`` or ``series``), what is wrong, the season and episode (0: all), open or resolved, who reported
    it, and its messages (the first one is the report itself)."""

    external_id: str
    kind: Literal["movie", "series"]
    ids: Mapping[str, str]
    issue_kind: IssueKind
    resolved: bool
    season: int
    episode: int
    reporter: str | None
    reporter_name: str
    comments: Sequence[ExternalIssueComment]
    created_at: datetime
    updated_at: datetime


@runtime_checkable
class IssueTracker(Protocol):
    """#619: the problems reported on titles in a request service, read and answered from the portal. Every
    write names the account it is made as (``as_account``: the member's own account there; ``None``: the
    portal's own key)."""

    async def issues(self, since: datetime | None) -> Sequence[ExternalIssue]:
        """The problems changed since ``since`` (all of them when ``None``), the latest change first."""
        ...

    async def report(
        self,
        kind: str,
        ids: Mapping[str, str],
        issue_kind: IssueKind,
        message: str,
        as_account: str | None,
        *,
        season: int = 0,
        episode: int = 0,
        signed: str = "",
    ) -> ExternalIssue | None:
        """Report a problem on a title; ``None`` when the service does not know the title (nothing to
        report it on). ``signed``: the author's name, written before the message when it is not made as
        their own account."""
        ...

    async def comment(
        self, external_id: str, message: str, as_account: str | None, *, signed: str = ""
    ) -> ExternalIssue: ...

    async def set_resolved(
        self, external_id: str, resolved: bool, as_account: str | None
    ) -> ExternalIssue: ...

    def page(self, external_id: str) -> str:
        """Where the problem is seen in the service's own pages, relative to its address."""
        ...


@dataclass(frozen=True, slots=True)
class TitleIds:
    """#619: what a request service knows a library title by — its kind and its strong ids, and its name."""

    kind: Literal["movie", "series"]
    ids: Mapping[str, str]
    title: str
    season: int = 0  # an episode's or a season's own title: which one (0: the whole title)
    episode: int = 0


@runtime_checkable
class IssueBridge(Protocol):
    """#619: Media's side of the reported problems kept in step with a request service — which library title
    a service's title is, and which member an account of that service is (verified links only), both ways."""

    async def title_of(self, kind: str, ids: Mapping[str, str]) -> TitleIds | None:
        """The library title (its ``object id`` in ``ids["portalab"]``), or ``None`` if unknown."""
        ...

    async def ids_of(self, object_id: UUID) -> TitleIds | None: ...

    async def member_of(self, service_id: UUID, account: str) -> UUID | None: ...

    async def account_of(self, service_id: UUID, member: UUID) -> str | None: ...


@dataclass(frozen=True, slots=True)
class QuotaWindow:
    """#3: one kind's request limit on the service — ``limit`` requests every ``days`` days (no limit:
    ``None``), how many count now and how many are left."""

    limit: int | None = None
    days: int | None = None
    used: int = 0
    remaining: int | None = None
    restricted: bool = False


@dataclass(frozen=True, slots=True)
class SourceQuota:
    movie: QuotaWindow = field(default_factory=QuotaWindow)
    tv: QuotaWindow = field(default_factory=QuotaWindow)


@dataclass(frozen=True, slots=True)
class QuotaLimits:
    """#3: limits as set (``None``: the service's default; a limit of 0: no limit)."""

    movie_limit: int | None = None
    movie_days: int | None = None
    tv_limit: int | None = None
    tv_days: int | None = None


@dataclass(frozen=True, slots=True)
class QuotaAccount:
    external_id: str
    name: str | None
    own: QuotaLimits
    quota: SourceQuota | None = None
    exempt: bool = False  # the service's managers have no quota (and theirs cannot be set)


@runtime_checkable
class RequestQuotas(Protocol):
    async def quota(self, external_user: str) -> SourceQuota: ...

    async def accounts(self) -> Sequence[QuotaAccount]: ...

    async def set_limits(self, external_user: str, limits: QuotaLimits) -> None: ...

    async def defaults(self) -> QuotaLimits: ...

    async def set_defaults(self, limits: QuotaLimits) -> None: ...


# what the request service says of a title: 1 unknown, pending, processing, partial(ly available), available
RequestableStatus = Literal["unknown", "pending", "processing", "partial", "available"]


@dataclass(frozen=True, slots=True)
class RequestableTitle:
    """#4: a film or a series one can ask for (TMDB, as the request service sees it)."""

    tmdb_id: str
    kind: str  # movie | series
    title: str
    year: int | None = None
    overview: str | None = None
    poster: str | None = None  # TMDB image path
    backdrop: str | None = None
    rating: float | None = None
    status: RequestableStatus = "unknown"
    release_date: str | None = None


@dataclass(frozen=True, slots=True)
class RequestableSeason:
    number: int
    name: str | None = None
    episodes: int | None = None
    air_date: str | None = None
    status: RequestableStatus = "unknown"  # pending: someone asked for it already


@dataclass(frozen=True, slots=True)
class RequestableDetails:
    title: RequestableTitle
    genres: tuple[str, ...] = ()
    runtime: int | None = None  # minutes
    tagline: str | None = None
    cast: tuple[tuple[str, str | None, str | None], ...] = ()  # name, character, TMDB profile path
    trailer: str | None = None  # a YouTube video key
    seasons: tuple[RequestableSeason, ...] = ()
    ids: Mapping[str, str] = field(default_factory=dict)  # tmdb, imdb, tvdb
    four_k: bool = False  # the service has a 4K server for this kind
    # the enriched details, in the shape of the library's own metadata (studios, budget and box office,
    # countries, languages, the saga, the exact release date, certification, crew, networks…)
    metadata: Mapping[str, Any] = field(default_factory=dict)


@runtime_checkable
class RequestDiscovery(Protocol):
    async def search(self, query: str, language: str, page: int = 1) -> Sequence[RequestableTitle]: ...

    async def shelf(self, name: str, language: str, page: int = 1) -> Sequence[RequestableTitle]:
        """``trending``, ``popular_movies``, ``popular_series``, ``upcoming_movies``, ``upcoming_series`` —
        ``page``: the next ones (issue 478: a household profile's shelf filled past what it keeps away)."""
        ...

    async def details(self, kind: str, tmdb_id: str, language: str) -> RequestableDetails | None: ...

    async def related(self, kind: str, tmdb_id: str, language: str) -> Sequence[RequestableTitle]:
        """Titles like this one (« You'll also like »)."""
        ...


@dataclass(frozen=True, slots=True)
class ServiceAccount:
    """An account on a connected service (027): what an administrator matches with a portal member."""

    external_id: str
    username: str | None = None
    display_name: str | None = None
    email: str | None = None
    # issue 582: can it still use the service (a former Plex friend stays in the server's list)? None: unknown
    active: bool | None = None


@runtime_checkable
class ServiceAccounts(Protocol):
    async def list_accounts(self) -> Sequence[ServiceAccount]: ...


def resolution_of(raw: object) -> str | None:
    """027: a resolution as a source names it (« 4k », « 2160 », « 1080 », « 720p », « 480 », « sd »…) or a
    frame height, as ``4k``, ``1080p``, ``720p`` or ``sd``."""
    text = str(raw or "").strip().lower()
    if not text:
        return None
    if "4k" in text or "uhd" in text:
        return "4k"
    digits = "".join(ch for ch in text if ch.isdigit())
    height = int(digits) if digits else None
    if height is None:
        return "sd" if text == "sd" else None
    if height >= 1440:
        return "4k"
    if height >= 900:
        return "1080p"
    if height >= 600:
        return "720p"
    return "sd"


@dataclass(frozen=True, slots=True)
class SourceActivity:
    """One play or reading session as the source recorded it (027, Telemetra-style raw history)."""

    ref: str  # unique id of the play on the source
    external_user_id: str
    kind: str  # one of ACTIVITY_KINDS
    title: str
    started_at: datetime
    stopped_at: datetime | None = None
    watched_s: float = 0.0  # time actually spent
    duration_s: float | None = None  # length of the item
    progress: float | None = None  # 0..1 reached at the end of the session
    item_external_id: str | None = None
    parent_title: str | None = None  # series, album, author
    ids: Mapping[str, str] = field(default_factory=dict)
    year: int | None = None
    device: str | None = None
    platform: str | None = None
    family: str | None = None  # sources reporting the same plays share it (``plex`` for Plex + Tautulli)
    priority: int = 10  # within a family, the higher source wins
    # 027: how it was streamed (``direct``, ``copy`` — direct stream —, ``transcode``) and the resolution
    # played (``4k``, ``1080p``, ``720p``, ``sd``), when the source tells
    stream: str | None = None
    quality: str | None = None
    # issue 682: from where it was played, when the source tells — the address itself is never stored
    network: str | None = None  # local, remote, relay, portal
    address: str | None = field(default=None, repr=False)


@dataclass(frozen=True, slots=True)
class ActivityPage:
    items: Sequence[SourceActivity]
    cursor: str | None = None  # pass it back for the next page; ``None`` when exhausted
    total: int | None = None  # how far the whole history goes, when the source tells (027 progress bar)
    position: int | None = None  # where this page ends, in the unit of ``total``


@runtime_checkable
class ActivityHistory(Protocol):
    async def history(self, *, since: datetime | None, cursor: str | None) -> ActivityPage: ...


@dataclass(frozen=True, slots=True)
class SourceRelease:
    """An upcoming (or just released) item announced by a service (027)."""

    external_id: str
    kind: str  # movie, episode
    title: str
    release_at: datetime
    release_type: str = "release"  # cinema, digital, physical, air
    parent_title: str | None = None
    season: int | None = None
    episode: int | None = None
    ids: Mapping[str, str] = field(default_factory=dict)
    available: bool = False
    overview: str | None = None
    # issue 620: a film in cinemas — when it comes home (on digital, else physical release), if told
    home_at: datetime | None = None


@runtime_checkable
class ReleaseCalendar(Protocol):
    async def upcoming(self, start: datetime, end: datetime) -> Sequence[SourceRelease]: ...


@dataclass(frozen=True, slots=True)
class SourceDownload:
    """An item a download manager is working on (027): queued, downloading or importing."""

    external_id: str
    kind: str  # movie, episode
    title: str
    status: str  # queued, downloading, importing, paused, warning, failed
    progress: float  # 0..1
    ids: Mapping[str, str] = field(default_factory=dict)
    parent_title: str | None = None
    season: int | None = None
    episode: int | None = None
    eta: datetime | None = None
    # 027: what the request journey shows — the client's name and id (a torrent hash), the release, why
    # it waits (« manual import needed », a client error…)
    download_id: str | None = None
    client: str | None = None
    release: str | None = None
    attention: str | None = None  # import_blocked | import_pending | failed | warning
    messages: tuple[str, ...] = ()
    size: int | None = None


@runtime_checkable
class DownloadQueue(Protocol):
    async def queue(self) -> Sequence[SourceDownload]: ...


@dataclass(frozen=True, slots=True)
class AcquisitionEvent:
    """One step a download manager went through for a title: grabbed, failed, imported, deleted…"""

    event: str  # grabbed | failed | imported | deleted | renamed | ignored
    at: datetime
    release: str | None = None
    client: str | None = None
    detail: str | None = None
    indexer: str | None = None  # #354: where the release was found
    download_id: str | None = None  # #354: the download client's id (a torrent's hash)


@dataclass(frozen=True, slots=True)
class SourceEpisode:
    """Issue 666: an episode a download manager knows — when it airs, whether its file is there."""

    season: int
    episode: int
    title: str | None = None
    air_at: datetime | None = None  # ``None``: no date announced yet
    has_file: bool = False


@dataclass(frozen=True, slots=True)
class SourceAcquisition:
    """027: where a download manager stands on one title (Radarr's film, Sonarr's series)."""

    service_name: str
    tracked: bool
    monitored: bool = False
    has_file: bool = False
    status: str | None = None  # announced | inCinemas | released | continuing | ended | upcoming
    searchable: bool | None = None  # Radarr's « is available » (minimum availability reached)
    added_at: datetime | None = None
    releases: Mapping[str, datetime] = field(default_factory=dict)  # cinema, digital, physical, air
    files: int = 0
    expected: int = 0  # episodes (series) or 1 (film)
    size: int | None = None
    quality: str | None = None
    link: str | None = None  # the title's page in the manager
    history: tuple[AcquisitionEvent, ...] = ()
    episodes: tuple[SourceEpisode, ...] = ()  # issue 666: a series' episodes, aired or to come


@dataclass(frozen=True, slots=True)
class FoundRelease:
    title: str
    indexer: str | None
    size: int | None
    quality: str | None
    seeders: int | None
    approved: bool
    rejections: tuple[str, ...] = ()


@runtime_checkable
class Acquisition(Protocol):
    async def status(self, kind: str, ids: Mapping[str, str]) -> SourceAcquisition | None:
        """``None`` when this manager does not follow the title."""
        ...

    async def search(self, kind: str, ids: Mapping[str, str]) -> Sequence[FoundRelease]:
        """An interactive search on the indexers — slow: called on demand only."""
        ...


@dataclass(frozen=True, slots=True)
class TorrentState:
    """027: a transfer as the torrent client sees it (matched to a download manager's queue by hash)."""

    download_id: str  # lower-case info hash
    name: str
    state: str  # downloading | stalled | queued | paused | checking | seeding | error | metadata
    progress: float
    download_speed: int = 0  # bytes/s
    upload_speed: int = 0
    eta_s: int | None = None
    seeds: int | None = None
    peers: int | None = None
    client: str = ""
    # #58: the whole picture on a title's page — its size and how much came in, what went out (and the
    # share ratio), and the swarm the tracker knows (seeders and leechers beyond the connected ones)
    size: int | None = None
    downloaded: int | None = None
    uploaded: int | None = None
    ratio: float | None = None
    swarm_seeds: int | None = None
    swarm_peers: int | None = None


@runtime_checkable
class DownloadClient(Protocol):
    async def torrents(self, hashes: Sequence[str]) -> Sequence[TorrentState]: ...


@dataclass(frozen=True, slots=True)
class LeavingItem:
    """#57: a title a cleanup tool (Maintainerr) has scheduled for deletion."""

    external_id: str  # the media server's id of the item (a Plex rating key, a Jellyfin id)
    kind: str  # movie | series | season | episode
    collection: str  # the rule's collection that holds it
    added_at: datetime
    delete_at: datetime | None = None  # ``None``: the collection deletes nothing by itself
    ids: Mapping[str, str] = field(default_factory=dict)  # tmdb, tvdb
    size: int | None = None
    rule: str = ""  # the tool's id of that collection
    manual: bool = False  # put there by hand, by no rule
    unread: bool = False  # the tool could not read all it needs at its last pass: its list may be out of date


@runtime_checkable
class MediaCleanup(Protocol):
    async def leaving(self) -> Sequence[LeavingItem]: ...

    async def why(self, external_id: str, rule: str) -> CleanupReason:
        """Issue 677: the conditions of that rule, and what each one is for this title."""
        ...

    async def keep(self, external_id: str) -> None:
        """Exclude the item from every rule: it is no longer deleted."""
        ...


@runtime_checkable
class ItemLinks(Protocol):
    async def item_path(self, external_id: str, kind: str) -> str | None:
        """The path (and fragment) of a title's page in the service, joined to its public address — or a
        whole ``https://`` address when the service has a universal one (Plex's web app)."""
        ...


@dataclass(frozen=True, slots=True)
class TechnicalStream:
    """#354: one stream of a title's file — a video, an audio track or subtitles, as its server reads it."""

    kind: Literal["video", "audio", "subtitle"]
    codec: str | None = None
    language: str | None = None
    title: str | None = (
        None  # the server's own words: « Français (EAC3 5.1) », « 4K DoVi/HDR10 (HEVC Main 10) »
    )
    channels: str | None = None  # 5.1, stereo…
    resolution: str | None = None  # 2160p, 1080p…
    dynamic_range: str | None = None  # SDR, HDR10, Dolby Vision…
    bitrate: int | None = None  # kb/s
    forced: bool = False
    default: bool = False


@dataclass(frozen=True, slots=True)
class TechnicalFile:
    path: str | None
    size: int | None  # bytes
    container: str | None
    duration_s: float | None
    bitrate: int | None  # kb/s
    streams: tuple[TechnicalStream, ...] = ()


@dataclass(frozen=True, slots=True)
class TechnicalSheet:
    """#354: what a media server holds of a title — when it was added, its files and their streams."""

    added_at: datetime | None
    files: tuple[TechnicalFile, ...] = ()


def video_resolution(width: int | None, height: int | None) -> str | None:
    """#354: a picture's resolution as people name it — by its width, so that a scope film (1920 x 800) is
    1080p, not « 800p »."""
    if width:
        for least, name in (
            (3800, "2160p"),
            (2500, "1440p"),
            (1900, "1080p"),
            (1260, "720p"),
            (1000, "576p"),
        ):
            if width >= least:
                return name
    return f"{height}p" if height else None


@runtime_checkable
class MediaTechnical(Protocol):
    async def technical(self, external_id: str, kind: str) -> TechnicalSheet | None:
        """A title's files and streams in the media server (None: not known there)."""
        ...


@dataclass(frozen=True, slots=True)
class MetadataPerson:
    name: str
    role: str | None = None  # character or job
    department: str = "cast"  # cast, directing, writing, production…
    image: str | None = None  # opaque ref served by the provider
    ids: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class MetadataRecord:
    """What a metadata provider knows about one film, series or book (027)."""

    ids: Mapping[str, str]
    title: str
    original_title: str | None = None
    tagline: str | None = None
    overview: str | None = None
    genres: Sequence[str] = ()
    release_date: str | None = None  # ISO date
    runtime_min: int | None = None
    countries: Sequence[str] = ()
    languages: Sequence[str] = ()
    studios: Sequence[str] = ()
    budget: int | None = None
    revenue: int | None = None
    vote_average: float | None = None
    vote_count: int | None = None
    status: str | None = None
    certification: str | None = None
    # 032: the main countries' age ratings ({"FR": "12", "US": "R"…}): a child's limit holds to the strictest
    certifications: Mapping[str, str] = field(default_factory=dict)
    # issue 478: every release of the main countries with its own rating — {country, type (premiere,
    # cinema_limited, cinema, digital, physical, tv), certification, note (« Visa CNC 142250 », « Netflix »),
    # descriptors, date}: a film is rated for the cinema, the TV and each platform apart
    releases: Sequence[Mapping[str, Any]] = ()
    collection: Mapping[str, Any] | None = None  # {id, name, poster}
    seasons: int | None = None
    episodes: int | None = None
    networks: Sequence[str] = ()
    poster: str | None = None
    backdrop: str | None = None
    people: Sequence[MetadataPerson] = ()
    keywords: Sequence[str] = ()
    # 027: other artwork, swiped through at the top of the title's page
    backdrops: Sequence[str] = ()
    posters: Sequence[str] = ()


@dataclass(frozen=True, slots=True)
class PersonCredit:
    """#92 — one title of a person's filmography, as the metadata provider knows it. Issue 362: a book of
    their bibliography too (a book database's: Hardcover) — then ``tmdb_id`` is that database's id of the
    book, ``poster`` its cover's reference (fetched back through the provider) and ``position`` its volume in
    a series. #368: a game of a franchise (a game database's: IGDB), told the same way."""

    tmdb_id: str
    kind: Literal["movie", "series", "book", "game"]
    title: str
    year: int | None = None
    role: str | None = None  # the character, or the job (« Director »)
    department: str = "cast"  # cast, directing, writing…
    poster: str | None = None
    popularity: float = 0.0
    vote_average: float | None = None
    vote_count: int = 0
    position: float | None = None
    # #371: a part of a longer book (a translation split in volumes): the whole book's id there
    part_of: str | None = None


@dataclass(frozen=True, slots=True)
class PersonRecord:
    """#92 — what a metadata provider knows about a person: their biography, birth, what they are known
    for, how popular they are, and every title they took part in."""

    ids: Mapping[str, str]
    name: str
    biography: str | None = None
    birthday: str | None = None  # ISO date
    deathday: str | None = None
    place_of_birth: str | None = None
    known_for: str | None = None  # their main department (Acting, Directing, Writing…)
    portrait: str | None = None  # the service's own reference, fetched back through ``portrait``
    popularity: float | None = None
    also_known_as: Sequence[str] = ()
    credits: Sequence[PersonCredit] = ()


@dataclass(frozen=True, slots=True)
class RoleImage:
    """Issue 229: an image a person is tagged in, and the work it comes from (``media_id``: its TMDB id)."""

    media_type: str  # movie, tv
    media_id: str
    image: str  # a metadata image's reference
    image_type: str  # still, backdrop, poster
    aspect: float
    votes: float


@dataclass(frozen=True, slots=True)
class Artwork:
    """Issue 229: a work's artwork — its ``kind`` (background, thumb, clearart, character, logo, poster), a
    reference served by its provider, its language (``None``: no text on it) and how liked it is."""

    kind: str
    image: str
    lang: str | None
    likes: int


@runtime_checkable
class ArtworkProvider(Protocol):
    """Issue 229: a work's artwork from an art site, found by the ids the portal knows (a film by ``tmdb`` or
    ``imdb``, a series by ``tvdb``); ``fetch_artwork`` returns one image's bytes."""

    async def artwork(self, kind: str, ids: Mapping[str, str]) -> Sequence[Artwork]: ...

    async def fetch_artwork(self, ref: str, preview: bool = False) -> bytes: ...


@dataclass(frozen=True, slots=True)
class CharacterImage:
    """Issue 231: a role's own image in a work — who plays it (as the database names them), the character,
    the image (a reference its provider serves) and the role's place in the credits."""

    person: str
    character: str | None
    image: str
    sort: int


@runtime_checkable
class CharacterArt(Protocol):
    """Issue 231: the images of a work's roles (the characters themselves, drawn ones too), found by the ids
    the portal knows (``tmdb``, ``imdb``, ``tvdb``); only roles with an image of their own, never the
    actor's portrait. ``fetch_character`` returns one image's bytes."""

    async def characters(self, kind: str, ids: Mapping[str, str]) -> Sequence[CharacterImage]: ...

    async def fetch_character(self, ref: str) -> bytes: ...


@dataclass(frozen=True, slots=True)
class ImageHit:
    """Issue 229: an image a search found — where it is, what its page calls it, its size, who found it."""

    url: str
    title: str
    width: int
    height: int
    engine: str


@runtime_checkable
class ImageSearch(Protocol):
    """Issue 229: images on the web for a query (a self-hosted metasearch: SearXNG), and fetching one —
    from public addresses only, an image, of a bounded size."""

    async def images(self, query: str, limit: int = 30) -> Sequence[ImageHit]: ...

    async def fetch(self, url: str) -> bytes: ...


@runtime_checkable
class VideoFrames(Protocol):
    """Issue 230: still images of a title's own video, taken by its media server's files at given moments
    (fractions of its length, 0 to 1): JPEG bytes, in that order, a moment that cannot be taken left out.
    Nothing is copied: only the frames are read (byte ranges). A stream, one image at a time: each bounded
    by the provider itself (not kept as last-known data, as a call's answer would be)."""

    def frames(self, external_id: str, at: Sequence[float]) -> AsyncIterator[bytes]: ...


@runtime_checkable
class ThemeMusic(Protocol):
    """Issue 265: a series' theme music as its media server keeps it (Plex: the show's theme, an MP3) —
    ``None`` when it has none."""

    async def theme(self, external_id: str) -> bytes | None: ...


@runtime_checkable
class PeopleProvider(Protocol):
    """#92 — what a service knows of a person (TMDB, Seerr: biography and filmography; Jellyfin: biography
    and portrait; Grimmory: an author's description and photo). Found by the ids the portal knows of them
    (``tmdb``…) or, failing that, by name; ``portrait`` returns the image of a ``PersonRecord.portrait``."""

    async def person(self, name: str, ids: Mapping[str, str], language: str) -> PersonRecord | None: ...

    async def portrait(self, ref: str, size: str) -> bytes: ...


@dataclass(frozen=True, slots=True)
class BookSeries:
    """Issue 362 — a book series as a book database knows it: its volumes in order (``position``)."""

    ids: Mapping[str, str]
    name: str
    author: str | None = None
    volumes: Sequence[PersonCredit] = ()


@dataclass(frozen=True, slots=True)
class OwnedBook:
    """Issue 362 — a book of the library, told to a book database to find it there: ``key`` the library's
    reference of it, its title and authors, its identifiers by scheme (``isbn``, the database's own…)."""

    key: str
    title: str
    authors: Sequence[str] = ()
    ids: Mapping[str, Sequence[str]] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class BookEdition:
    """An edition of a book (#367): its own title (a translation's), its language (ISO 639-1), its format as
    the database names it (read, ebook, listened…), its identifiers, publisher, year and cover; ``readers``
    how many readers hold it."""

    title: str
    language: str | None = None
    format: str | None = None
    audio: bool = False  # an audiobook's edition
    ids: Mapping[str, Sequence[str]] = field(default_factory=dict)
    publisher: str | None = None
    year: int | None = None
    cover: str | None = None
    readers: int = 0


@dataclass(frozen=True, slots=True)
class BookDetails:
    """A book as a book database tells it (#367): ``ref`` its id there; its rating out of 10 like a film's;
    ``series`` each series it belongs to with its place; ``genres`` and ``moods`` as its readers tag it; its
    editions, the most held first."""

    ref: str
    title: str
    subtitle: str | None = None
    description: str | None = None
    year: int | None = None
    release_date: str | None = None
    pages: int | None = None
    cover: str | None = None
    authors: Sequence[str] = ()
    series: Sequence[tuple[str, float | None]] = ()
    genres: Sequence[str] = ()
    moods: Sequence[str] = ()
    rating: float | None = None
    votes: int = 0
    readers: int = 0
    editions: Sequence[BookEdition] = ()


@runtime_checkable
class BookSeriesProvider(Protocol):
    """Issue 362 — a book database (Hardcover). ``identify``: the library's books as it knows them (by an
    edition's ISBN, its own id, an edition's title by the same author), each ``OwnedBook.key`` with the
    books it may be (the likeliest first; ``tmdb_id`` their id); ``series``: a series' volumes, found by
    its name and told apart from its namesakes by the library's own volumes (``known``: their ids there);
    ``cover``: the image of a book's ``poster``."""

    async def identify(self, books: Sequence[OwnedBook]) -> Mapping[str, Sequence[PersonCredit]]: ...

    async def series(self, name: str, known: Sequence[str]) -> BookSeries | None: ...

    async def book(self, ref: str) -> BookDetails | None:
        """#367: a book's sheet — its description, authors, series, genres and editions."""
        ...

    async def search(self, query: str, language: str, limit: int) -> Sequence[PersonCredit]:
        """#373: books found by words of their title (or author), the most read first, each told in
        ``language`` when it has an edition in it; ``role`` their authors."""
        ...

    async def cover(self, ref: str, size: str) -> bytes: ...


EXTRA_VIDEO_KINDS = (
    "trailer",
    "teaser",
    "featurette",
    "behind_the_scenes",
    "interview",
    "clip",
    "deleted",
    "bloopers",
    "gameplay",
    "other",
)
ExtraVideoKind = Literal[
    "trailer",
    "teaser",
    "featurette",
    "behind_the_scenes",
    "interview",
    "clip",
    "deleted",
    "bloopers",
    "gameplay",
    "other",
]
YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


@dataclass(frozen=True, slots=True)
class ExtraVideo:
    """Issue 465: one video about a title — ``site`` ``youtube`` (``key`` the video's id, played by YouTube)
    or ``service`` (``key`` the media server's own item, played by the portal's player); ``picture`` a
    service video's picture reference (served by the provider's ``extra_image``)."""

    site: Literal["youtube", "service"]
    key: str
    name: str = ""
    kind: ExtraVideoKind = "other"
    language: str | None = None
    official: bool = False
    duration_s: float | None = None
    picture: str | None = None


@dataclass(frozen=True, slots=True)
class ExtraImage:
    """Issue 465: one more picture of a title — ``kind`` ``backdrop``, ``still``, ``fanart``, ``screenshot``
    or ``artwork``; ``ref`` the provider's reference (served by its ``extra_image``)."""

    kind: str
    ref: str
    lang: str | None = None


@dataclass(frozen=True, slots=True)
class MediaExtras:
    videos: Sequence[ExtraVideo] = ()
    images: Sequence[ExtraImage] = ()


@dataclass(frozen=True, slots=True)
class GameFranchise:
    """#368 — a franchise (or a series) as a game database knows it: its games, the oldest first
    (``tmdb_id`` their id there, ``poster`` their cover's reference)."""

    ids: Mapping[str, str]
    name: str
    games: Sequence[PersonCredit] = ()


@dataclass(frozen=True, slots=True)
class GameDetails:
    """#368 — a game as a game database tells it: ``ref`` its id there; its titles in other languages
    (``names``: language or region → title); its rating out of 10 like a film's; its platforms, studios and
    publishers; its franchises; ``images`` its screenshots and artworks (references); ``trailer`` a YouTube
    video id."""

    ref: str
    title: str
    summary: str | None = None
    storyline: str | None = None
    year: int | None = None
    release_date: str | None = None
    cover: str | None = None
    images: Sequence[str] = ()
    genres: Sequence[str] = ()
    themes: Sequence[str] = ()
    modes: Sequence[str] = ()
    platforms: Sequence[str] = ()
    developers: Sequence[str] = ()
    publishers: Sequence[str] = ()
    franchises: Sequence[str] = ()
    names: Mapping[str, str] = field(default_factory=dict)
    rating: float | None = None
    votes: int = 0
    trailer: str | None = None
    # issue 465: every video of it (named: a trailer, a gameplay video…), its screenshots and its artworks
    videos: Sequence[ExtraVideo] = ()
    screenshots: Sequence[str] = ()
    artworks: Sequence[str] = ()
    # issue 500: its strictest age rating among the boards' (« PEGI 12 », « ESRB T »); ``None``: unrated
    age_rating: str | None = None


@runtime_checkable
class GameDatabase(Protocol):
    """#368 — a game database (IGDB). ``franchise``: a franchise's games, found by its name and told apart
    from its namesakes by the library's own games (``known``: their ids there); ``game``: a game's sheet;
    ``image``: a cover, screenshot or artwork (``size``: ``cover``, ``screenshot``, ``artwork``)."""

    async def franchise(self, name: str, known: Sequence[str]) -> GameFranchise | None: ...

    async def game(self, ref: str) -> GameDetails | None: ...

    async def search(self, query: str, limit: int) -> Sequence[PersonCredit]:
        """#373: games found by words of their name; ``role`` their studio."""
        ...

    async def image(self, ref: str, size: str) -> bytes: ...


# issue 549: the lists a database ranks works in — this week's talk, the best known of all times, the
# classics, and a season's theme (``christmas``, ``halloween``, ``valentine``, ``summer``); issue 629: what is
# popular on a streaming platform (``provider``, its theme ``<platform>:<country>``, « netflix:FR »)
CHART_NAMES = ("trending", "popular", "timeless", "theme", "provider")
SEASONS = ("christmas", "halloween", "valentine", "summer")
# issue 629: the streaming platforms « Discover » tells the popular titles of, by their TMDB watch provider id
STREAMING_PLATFORMS = {
    "netflix": "8",
    "prime": "119",
    "disney": "337",
    "canal": "381",
    "apple": "350",
    "paramount": "531",
    "max": "1899",
}


def streaming_theme(theme: str | None) -> tuple[str, str] | None:
    """Issue 629: a ``provider`` list's theme read — its platform's TMDB id and its country (« FR »)."""
    platform, _, country = (theme or "").partition(":")
    if (
        platform not in STREAMING_PLATFORMS
        or len(country) != 2
        or not country.isascii()
        or not country.isupper()
    ):
        return None
    return STREAMING_PLATFORMS[platform], country


@dataclass(frozen=True, slots=True)
class ChartEntry:
    """Issue 549: a work on a database's list, in its rank — its kind (``movie``, ``series``, ``book``,
    ``game``), its name (in the member's language when the database has it, ``titles`` its others), the ids
    it is known by (``tmdb``, ``hardcover``, ``igdb``…), who made it, and its picture as the database refers
    to it (a TMDB path, a Hardcover image path, an IGDB image id)."""

    kind: str
    title: str
    ids: Mapping[str, str]
    year: int | None = None
    image: str | None = None
    creators: tuple[str, ...] = ()
    titles: tuple[str, ...] = ()


@runtime_checkable
class ChartsProvider(Protocol):
    """Issue 549 — a database's ranked lists. ``kinds``: the kinds of works it ranks; ``chart``: one list of
    one kind (``name`` in ``CHART_NAMES``; ``theme`` one of ``SEASONS`` for ``theme``, a platform of
    ``STREAMING_PLATFORMS`` and a country for ``provider``), the first first —
    empty for a list or a theme it does not tell."""

    def kinds(self) -> Sequence[str]: ...

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]: ...


@runtime_checkable
class ExtrasProvider(Protocol):
    """Issue 465: what a service knows of a title's videos and extra pictures — found by the title's ids
    (``tmdb``, ``tvdb``, ``imdb``, ``igdb``…) or, for the service holding it, by its own item
    (``external_id``, else None); ``extra_image`` one picture's bytes (``preview``: a small one)."""

    async def extras(
        self, kind: str, ids: Mapping[str, str], external_id: str | None, language: str
    ) -> MediaExtras: ...

    async def extra_image(self, ref: str, preview: bool = False) -> bytes: ...


@runtime_checkable
class MediaExtraFiles(Protocol):
    """Issue 667: a service whose own extras are also given as files a browser plays as they are (mp4) —
    nothing converted, no session on the service."""

    def extra_file(self, ref: str, byte_range: str | None) -> "AbstractAsyncContextManager[StreamBody]":
        """The extra's file, from ``byte_range`` (an HTTP ``Range`` value); ``ProviderNotFound`` when it has
        none a browser plays."""
        ...


@runtime_checkable
class MetadataProvider(Protocol):
    async def lookup(
        self, kind: str, ids: Mapping[str, str], title: str, year: int | None, language: str
    ) -> MetadataRecord | None: ...

    async def fetch_image(self, ref: str, size: str) -> bytes: ...

    async def role_images(self, person_id: str) -> Sequence[RoleImage]:
        """Issue 229: the images a person (its provider's id) is tagged in, each with its work."""
        ...

    async def saga(self, collection_id: str, language: str) -> Sequence[PersonCredit] | None:
        """Issue 361: the films of a saga (a ``MetadataRecord.collection``'s id), for its page; ``None`` when
        the provider does not know it."""
        ...


# --- 027 (#2): the portal's player ---------------------------------------------------------------------
# The qualities a member picks, as Plex offers them: ``original`` streams the file as it is whenever the
# browser can (the video copied, at most the audio converted); the others cap the bitrate and the size.
QUALITIES: dict[str, tuple[int, int, int] | None] = {  # key → (max kbps, width, height)
    "original": None,
    "20m": (20_000, 1920, 1080),
    "12m": (12_000, 1920, 1080),
    "10m": (10_000, 1920, 1080),
    "8m": (8_000, 1920, 1080),
    "6m": (6_000, 1920, 1080),
    "4m": (4_000, 1280, 720),
    "3m": (3_000, 1280, 720),
    "2m": (2_000, 1280, 720),
    "1500k": (1_500, 854, 480),
    "720k": (720, 640, 360),
    "320k": (320, 426, 240),
}


# what a device may decode beyond H.264 and AAC (``…10``: 10-bit pictures, HDR included); ``to_hevc``: a
# picture the service has to convert may be HEVC, up to 1080p
DECODABLE = ("hevc", "hevc10", "av1", "av110", "to_hevc", "ac3", "eac3", "opus", "flac")


@dataclass(frozen=True, slots=True)
class StreamTrack:
    """An audio or subtitle track of one version of a title."""

    id: str
    kind: str  # audio | subtitle
    label: str
    language: str | None = None
    codec: str | None = None
    channels: int | None = None
    default: bool = False
    forced: bool = False
    selected: bool = False  # the member's current choice on the service
    text: bool = True  # a subtitle drawn as text by the player; image formats (PGS, VobSub) are burnt in
    external: bool = False  # a sidecar file next to the video


@dataclass(frozen=True, slots=True)
class StreamVersion:
    """One copy of a title (a 4K and a 1080p file of one film, say), with its tracks."""

    index: int
    label: str
    resolution: str | None = None  # 4k | 1080p | 720p | sd
    width: int | None = None
    height: int | None = None
    bitrate_kbps: int | None = None
    container: str | None = None
    video_codec: str | None = None
    audio_codec: str | None = None
    hdr: bool = False
    bit_depth: int | None = None  # of the picture: 8, or 10 (HDR, most HEVC releases)
    size: int | None = None
    audio: tuple[StreamTrack, ...] = ()
    subtitles: tuple[StreamTrack, ...] = ()
    previews: str | None = None  # the service's seek-bar previews of this file, an opaque ref (``image``)


@dataclass(frozen=True, slots=True)
class StreamMarker:
    """A stretch of the title: ``intro`` and ``credits`` (skippable), or a ``chapter`` with its name."""

    kind: str
    start_s: float
    end_s: float
    label: str | None = None
    image: str | None = None  # a chapter's picture, an opaque ref read through the channel's ``image``


@dataclass(frozen=True, slots=True)
class PlayableItem:
    """What the player needs to know of a title before playing it, as the member's account sees it."""

    external_id: str
    kind: str  # movie | episode | clip (issue 465: a title's extra — its trailer, a featurette…)
    title: str
    duration_s: float | None = None
    resume_s: float = 0.0  # where the member stopped last time (0 = from the start)
    watched: bool = False
    parent_title: str | None = None  # the series of an episode
    label: str | None = None  # « S02E05 »
    year: int | None = None
    versions: tuple[StreamVersion, ...] = ()
    markers: tuple[StreamMarker, ...] = ()
    chapters: tuple[StreamMarker, ...] = ()
    previous_id: str | None = None  # the episodes around this one
    next_id: str | None = None
    next_label: str | None = None
    image: str | None = None  # opaque ref served by ``media.library``'s ``fetch_image``
    series_id: str | None = None  # issue 466: an episode's series (its item), which the title must be


@dataclass(frozen=True, slots=True)
class ResumePoint:
    """027 (#23): a title the member is in the middle of on the service — or, without a position, the next
    episode of a series they follow (the service's own « Continue watching »)."""

    external_id: str
    kind: str  # movie | episode
    title: str
    parent_title: str | None = None  # the series of an episode
    label: str | None = None  # « S02E05 »
    position_s: float = 0.0  # 0: up next, not started
    series_id: str | None = None  # an episode's series on the service (its poster, its page)
    duration_s: float | None = None
    at: datetime | None = None  # when the member last watched
    ids: Mapping[str, str] = field(default_factory=dict)
    year: int | None = None


@dataclass(frozen=True, slots=True)
class StreamOptions:
    version: int = 0
    quality: str = "original"  # a key of QUALITIES
    audio: str | None = None  # a track id, or the member's current choice
    subtitle: str | None = None  # a track id, or ``None`` for none
    burn: bool = False  # burn the subtitle into the picture (always so for image formats)
    subtitle_size: int = 100  # percent, for burnt subtitles
    boost: int = 100  # audio boost, percent (Plex: 100 to 300)
    # what the device decodes beyond H.264 and AAC, for this file (keys of DECODABLE): sent as it is
    decodes: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        # read back from a ticket (JSON: a list); in one order, unknown names dropped
        object.__setattr__(self, "decodes", tuple(c for c in DECODABLE if c in self.decodes))


@dataclass(frozen=True, slots=True)
class StreamStart:
    """A started stream: its media playlist (relative to the session), and what the service decided."""

    session: str
    playlist: str  # e.g. ``session/<id>/base/index.m3u8``
    video: str  # direct | copy | transcode
    audio: str  # copy | transcode
    subtitles: str  # none | text | burn
    width: int | None = None
    height: int | None = None
    bitrate_kbps: int | None = None
    video_codec: str | None = None
    audio_codec: str | None = None


@dataclass(frozen=True, slots=True)
class StreamBody:
    """An answer of the service streamed through the portal (a playlist or a segment)."""

    status: int
    content_type: str
    length: int | None
    chunks: AsyncIterator[bytes]
    content_range: str | None = None  # #20: the part of the file a 206 answer carries (``bytes a-b/n``)


@dataclass(frozen=True, slots=True)
class SubtitleCue:
    start_s: float
    end_s: float
    text: str


@dataclass(frozen=True, slots=True)
class LiveChannel:
    """Issue 553: a live TV channel of the media server — its id there (Plex: the guide's id of the channel,
    ``C6.54.tunarr.com``), its number and name, and its logo as an opaque ref (``image``)."""

    key: str
    number: str
    name: str
    logo: str | None = None


@dataclass(frozen=True, slots=True)
class LiveAiring:
    """Issue 553: what a channel shows from ``begins_at`` to ``ends_at``: a film, an episode (``series``,
    ``label`` « S01E04 ») or anything else, with its picture as an opaque ref (``image``)."""

    channel: str
    title: str
    begins_at: datetime
    ends_at: datetime
    kind: str = "other"  # movie | episode | other
    series: str | None = None
    label: str | None = None
    summary: str | None = None
    year: int | None = None
    rating: str | None = None
    image: str | None = None


class LiveTunerBusy(Exception):
    """Issue 553: the server could not tune the channel — every tuner is in use (or the tuner is away)."""


@runtime_checkable
class LiveTuner(Protocol):
    """Issue 553 — a media server's tuner, called directly (never retried nor answered from a cache): a
    channel's stream started (transcoded as the server decides, ``StreamStart`` as a title's: its playlists,
    segments, keep-alive and end then go through the same service's ``media.streaming`` channel, as its own
    account), and the pictures its guide refers to."""

    async def start(self, channel: str, options: StreamOptions, session: str) -> StreamStart: ...

    async def image(self, ref: str) -> bytes: ...


@runtime_checkable
class LiveTvProvider(Protocol):
    """Issue 553 — a media server's live TV: its channels and what they show between two times (guarded,
    as any provider call), and its ``tuner`` for the streams."""

    async def channels(self) -> Sequence[LiveChannel]: ...

    async def airings(self, start: datetime, end: datetime) -> Sequence[LiveAiring]: ...

    def tuner(self) -> LiveTuner: ...


@runtime_checkable
class StreamChannel(Protocol):
    """One member's line to the service: every call is made as their account on it."""

    async def playable(self, external_id: str) -> PlayableItem: ...

    async def start(self, external_id: str, options: StreamOptions, session: str) -> StreamStart: ...

    def open(self, session: str, path: str) -> AbstractAsyncContextManager[StreamBody]:
        """A playlist or segment of a started stream (``path`` relative to the transcoder)."""
        ...

    def subtitles(
        self, external_id: str, options: StreamOptions, session: str
    ) -> AbstractAsyncContextManager[AsyncIterator[SubtitleCue]]:
        """The selected text subtitle as the transcoder reaches it, from where the stream stands."""
        ...

    async def report(
        self, external_id: str, session: str, state: str, position_s: float, duration_s: float | None
    ) -> None:
        """Where the member is (``playing``, ``paused``, ``stopped``): resume point, « watched », and the
        service's own activity (Tautulli sees the play)."""
        ...

    async def stop(self, session: str) -> None: ...

    async def image(self, ref: str, at_s: float | None = None) -> bytes:
        """A chapter's picture, or the preview of ``previews`` at ``at_s`` (JPEG)."""
        ...

    async def reset(self, external_id: str) -> None:
        """Forget where the member stopped (no resume point), keeping « watched » as it was."""
        ...

    async def continuing(self, limit: int) -> Sequence[ResumePoint]:
        """The member's « Continue watching » on the service, most recent first."""
        ...


@runtime_checkable
class MediaStreaming(Protocol):
    def channel(self, external_user_id: str | None) -> StreamChannel:
        """The channel of one account on the service (``None``: the service's own account)."""
        ...


# --- #20: listening in the portal ------------------------------------------------------------------------
@dataclass(frozen=True, slots=True)
class AudioChapter:
    index: int
    title: str
    start_s: float
    end_s: float


@dataclass(frozen=True, slots=True)
class AudioTrack:
    """One file of an audiobook made of several (a file per chapter): where it starts in the whole."""

    index: int
    title: str
    start_s: float
    duration_s: float
    size: int | None = None


@dataclass(frozen=True, slots=True)
class AudioPosition:
    """Where the account stopped on the service: in the whole, and in which file."""

    position_s: float
    track: int | None = None
    percent: float | None = None  # 0..1
    at: datetime | None = None


@dataclass(frozen=True, slots=True)
class AudioItem:
    external_id: str
    kind: str  # audiobook | track
    title: str
    author: str | None = None
    narrator: str | None = None
    duration_s: float | None = None
    chapters: tuple[AudioChapter, ...] = ()
    tracks: tuple[AudioTrack, ...] = ()  # several files; empty: one file with its chapters
    codec: str | None = None
    bitrate_kbps: int | None = None
    position: AudioPosition | None = None  # the service's resume point for this account
    file_ref: str | None = None  # the service's own id of the file (its progress is kept per file)


@runtime_checkable
class AudioChannel(Protocol):
    """One member's line to the service for listening."""

    async def item(self, external_id: str) -> AudioItem: ...

    def open(
        self, external_id: str, track: int | None, byte_range: str | None
    ) -> AbstractAsyncContextManager[StreamBody]:
        """The audio file (or one file of several), from ``byte_range`` (an HTTP ``Range`` value)."""
        ...

    async def report(self, item: AudioItem, position: AudioPosition) -> None:
        """Write where the member is back to the service (resume point, « read » at the end)."""
        ...


@runtime_checkable
class MediaAudio(Protocol):
    def channel(self, external_user_id: str | None, token: str | None = None) -> AudioChannel:
        """The channel of one account on the service (``None``: the service's own account). ``token``
        (issue 586): the member's own access to the service — their position is then read and written as
        them; the files still come through the service's account."""
        ...


# --- issue 168: the homelab's radio ------------------------------------------------------------------------
@dataclass(frozen=True, slots=True)
class RadioTrack:
    title: str
    artist: str | None = None
    album: str | None = None
    year: int | None = None
    genre: str | None = None
    cover_ref: str | None = None  # the station's own id of its cover, relayed by the portal
    started_at: datetime | None = None
    duration: float | None = None  # seconds
    requested_by: str | None = None


@dataclass(frozen=True, slots=True)
class RadioState:
    station: str
    on_air: bool
    current: RadioTrack | None = None
    upcoming: tuple[RadioTrack, ...] = ()
    recent: tuple[RadioTrack, ...] = ()
    host: str | None = None  # the DJ's name
    tagline: str | None = None
    listeners: int | None = None
    mood: str | None = None


@dataclass(frozen=True, slots=True)
class RadioRequest:
    """A song asked for: ``pending`` while the DJ looks, then ``queued`` (with the track), ``failed``
    (``detail`` says why), or ``unknown`` once the station forgot it."""

    id: str | None
    status: str
    detail: str | None = None
    track: RadioTrack | None = None


@runtime_checkable
class RadioStation(Protocol):
    async def state(self) -> RadioState: ...

    async def ask(self, text: str, name: str) -> RadioRequest:
        """Ask the station's DJ for a song, a vibe or « more like this », credited to ``name``."""
        ...

    async def request_status(self, request_id: str) -> RadioRequest: ...

    def listen(self) -> AbstractAsyncContextManager[StreamBody]:
        """The live stream, relayed as it plays."""
        ...

    async def cover(self, cover_ref: str) -> bytes: ...


# --- #21: reading in the portal --------------------------------------------------------------------------
READING_FORMATS: tuple[str, ...] = ("epub", "pdf", "cbx")  # what the portal's reader opens


@dataclass(frozen=True, slots=True)
class BookFormat:
    """One file of a book: an EPUB and a PDF of the same title are two formats."""

    file_ref: str
    format: str  # epub | pdf | cbx | mobi | azw3 | fb2
    size: int | None = None
    pages: int | None = None


@dataclass(frozen=True, slots=True)
class ReadingPosition:
    """Where the account stopped in one format: an EPUB CFI, or a page number for PDF and comics."""

    format: str
    position: str
    percent: float  # 0..1
    file_ref: str | None = None
    at: datetime | None = None


@dataclass(frozen=True, slots=True)
class ReadableBook:
    external_id: str
    title: str
    author: str | None = None
    formats: tuple[BookFormat, ...] = ()
    positions: tuple[ReadingPosition, ...] = ()


@runtime_checkable
class ReadingChannel(Protocol):
    async def book(self, external_id: str) -> ReadableBook: ...

    def open(self, external_id: str, file_ref: str) -> AbstractAsyncContextManager[StreamBody]:
        """The whole file of one format (EPUB, PDF)."""
        ...

    async def pages(self, external_id: str, file_ref: str) -> list[int]:
        """The page numbers of a comic book archive."""
        ...

    def page(self, external_id: str, file_ref: str, number: int) -> AbstractAsyncContextManager[StreamBody]:
        """One page of a comic book archive, as an image."""
        ...

    async def report(self, book: ReadableBook, position: ReadingPosition) -> None:
        """Write the reading position back to the service."""
        ...


@runtime_checkable
class MediaReading(Protocol):
    def channel(self, external_user_id: str | None, token: str | None = None) -> ReadingChannel:
        """As :meth:`MediaAudio.channel` (``token``: the member's own access, issue 586)."""
        ...


@dataclass(frozen=True, slots=True)
class LibrarySitting:
    """Issue 626: one sitting in the portal's reader or player, told to the library as a session of its own —
    so another portal reading the library's sessions sees it too."""

    kind: str  # book | audiobook
    started_at: datetime
    ended_at: datetime
    seconds: int
    percent: float | None = None  # 0..1, how far the member got
    format: str | None = None  # epub | pdf | cbx (a book); none for an audiobook


@runtime_checkable
class SittingLog(Protocol):
    """Issue 626: a listening or reading channel that keeps sessions (Grimmory's statistics)."""

    async def record(self, external_id: str, sitting: LibrarySitting) -> bool:
        """The sitting, written as the channel's account — False when that account is not the member's
        (nothing written: it would be someone else's)."""
        ...


# --- issue 586: a member's own access to a library ----------------------------------------------------------
@dataclass(frozen=True, slots=True)
class MemberGrant:
    """What a library gives the portal once a member signed in there as themselves — never their password:
    a short-lived access token and, when the library has one, the token that renews it."""

    account: str  # the member's account id in the library (what the account links name)
    username: str | None
    access_token: str
    access_expires_at: datetime
    refresh_token: str | None = None
    refresh_expires_at: datetime | None = None


@runtime_checkable
class MemberAccess(Protocol):
    """Issue 586: a member signs in to the library once; the portal then reads and writes as them (their
    reading position, their sessions in their statistics)."""

    async def sign_in(self, username: str, password: str) -> MemberGrant:
        """The password goes to the library and is forgotten; refused: ``ProviderAuthError``."""
        ...

    async def refresh(self, refresh_token: str) -> MemberGrant:
        """A new access (and, when the library rotates it, a new refresh token); refused or expired there:
        ``ProviderAuthError`` — the member signs in again."""
        ...

    async def is_service_account(self, account: str) -> bool:
        """Whether ``account`` is the one the service itself is configured with (its holder needs no access
        of their own: the service's is theirs)."""
        ...

    async def sessions(
        self, access_token: str, account: str, since: datetime | None
    ) -> Sequence[SourceActivity]:
        """The member's own reading and listening sessions since ``since`` (``None``: all of them), as the
        library keeps them for their account (``external_user_id``: ``account``)."""
        ...


DIGEST = "media.digest"


@dataclass(frozen=True, slots=True)
class DigestItem:
    """One title of a newsletter (027): what came out, arrived or comes next in the library."""

    title: str
    kind: str  # movie | series | book | audiobook | game | album
    date: str  # ISO day
    route: str  # portal route (``/media/<id>`` or ``/media/insights``)
    detail: str | None = None  # « S02E05 », a release type…
    # #316: what an edition's card tells of it — its picture (a portal image id), year, genres, overview
    object_id: str | None = None
    picture: str | None = None
    year: int | None = None
    genres: tuple[str, ...] = ()
    overview: str | None = None
    rating: float | None = None
    # issue 610: its backdrop (« w-<file> », the metadata provider's wide picture) — films and series only
    backdrop: str | None = None


@runtime_checkable
class MediaDigest(Protocol):
    """027: the library's news for newsletters, read by the portal's own media module."""

    async def releases(self, since: date, until: date, limit: int) -> list[DigestItem]: ...

    async def additions(self, since: datetime, limit: int) -> list[DigestItem]: ...

    async def upcoming(self, until: date, limit: int) -> list[DigestItem]: ...


EDITION = "media.edition"


@runtime_checkable
class MediaEdition(Protocol):
    """#316: what a self-writing newsletter tells beyond the titles — the period's figures (plays, hours,
    members, by kind) and its most watched works — and the pictures it shows, by their portal id."""

    async def period(self, days: int, *, top: int, tz: str = "UTC") -> dict[str, Any]: ...

    async def picture(self, image_id: str) -> bytes | None: ...

    # #323: the requests of the period, the latest first — ``detail`` their state
    async def requests(self, days: int, limit: int) -> list[DigestItem]: ...


MENTIONS = "media.mentions"


@dataclass(frozen=True, slots=True)
class Mention:
    """#299: a library title or a person a text names — ``ref``: the title's object id, or the person's name
    as the library credits them; ``route``: their page."""

    kind: Literal["title", "person"]
    ref: str
    label: str
    route: str


@runtime_checkable
class MediaMentions(Protocol):
    """#299: which library titles and people each text names (a news item's title and summary) — read by
    the portal's own media module, without a member's rights (the library's names are not personal)."""

    async def mentions(self, texts: Sequence[str], limit: int = 6) -> list[list[Mention]]: ...


def _spec(name: str, protocol: type[Any], description: str) -> CapabilitySpec:
    return CapabilitySpec(
        name=name, version="1.0", protocol=protocol, multi_provider=True, description=description
    )


SPECS: tuple[CapabilitySpec, ...] = (
    _spec(LIBRARY, MediaLibrary, "Media library of one service (sync records + images)"),
    _spec(PLAYBACK, MediaPlayback, "Live playback sessions and recent history of one service"),
    _spec(REQUESTS, RequestService, "Media requests on one request service"),
    _spec(ACCOUNTS, ServiceAccounts, "User accounts of one service, to match with portal members (027)"),
    _spec(SERVICE_ACCESS, ServiceAccess, "An account's access to one service: cut, given back (#684)"),
    _spec(ACTIVITY_HISTORY, ActivityHistory, "Full play/read history of one service, paged (027)"),
    _spec(CALENDAR, ReleaseCalendar, "Upcoming releases announced by one service (027)"),
    _spec(METADATA, MetadataProvider, "Metadata provider enriching the catalog (027)"),
    _spec(DOWNLOADS, DownloadQueue, "What a download manager is fetching or importing now (027)"),
    _spec(ACQUISITION, Acquisition, "Where a download manager stands on one title, and its search (027)"),
    _spec(DOWNLOAD_CLIENTS, DownloadClient, "Transfers of a torrent client, by hash (027)"),
    _spec(ITEM_LINKS, ItemLinks, "Where a title opens in its service (027)"),
    _spec(PLAYBACK_CONTROL, PlaybackControl, "Stopping a play on its media server (#671)"),
    _spec(PLAYBACK_DETAILS, PlaybackDetails, "How each play under way is streamed, and from where (#679)"),
    _spec(PLAYED_DETAILS, PlayedDetails, "How past plays were streamed, and from where (#679)"),
    _spec(WATCH_ALERTS, WatchAlerts, "Unusual plays and trust per account, from a monitoring tool (#682)"),
    _spec(TECHNICAL, MediaTechnical, "A title's files and streams in its media server (#354)"),
    _spec(STREAMING, MediaStreaming, "Play a title in the portal, transcoded by its service (027)"),
    _spec(AUDIO, MediaAudio, "Listen to an audiobook in the portal, relayed with byte ranges (#20)"),
    _spec(READING, MediaReading, "Read a book in the portal: EPUB, PDF, comic book archives (#21)"),
    _spec(MEMBER_ACCESS, MemberAccess, "A member's own sign-in to a library: their position, sessions (586)"),
    _spec(RADIO, RadioStation, "A radio station of the homelab: listen, what plays, ask for a song (168)"),
    _spec(CLEANUP, MediaCleanup, "Titles a cleanup tool will delete, and keeping one (#57)"),
    _spec(IMAGE_SEARCH, ImageSearch, "Images found on the web for a query, fetched safely (issue 229)"),
    _spec(ARTWORK, ArtworkProvider, "A work's artwork from an art site: backgrounds, clearart (229)"),
    _spec(VIDEO_FRAMES, VideoFrames, "Still images taken from a title's own video file (issue 230)"),
    _spec(EXTRA_FILES, MediaExtraFiles, "A title's own trailers, as files a browser plays (issue 667)"),
    _spec(THEMES, ThemeMusic, "A series' theme music, from its media server (issue 265)"),
    _spec(CHARACTERS, CharacterArt, "Each role's own image in a work, from a community database (231)"),
    _spec(ISSUES, IssueTracker, "Problems members report on titles in a request service (#619)"),
    _spec(ISSUE_BRIDGE, IssueBridge, "A title's ids and a member's account, for reported problems (#619)"),
    _spec(REQUEST_QUOTAS, RequestQuotas, "Each account's request limits on the request service (#3)"),
    _spec(REQUEST_DISCOVERY, RequestDiscovery, "Titles one can ask for: search, shelves, details (#4)"),
    _spec(PEOPLE, PeopleProvider, "What a service knows of a person: biography, portrait, titles (#92)"),
    _spec(BOOK_SERIES, BookSeriesProvider, "A book series' volumes, from a book database (issue 362)"),
    _spec(GAME_DATABASE, GameDatabase, "A franchise's games and a game's sheet, from a game database (#368)"),
    _spec(EXTRAS, ExtrasProvider, "A title's videos (trailers, featurettes…) and extra pictures (issue 465)"),
    _spec(CHARTS, ChartsProvider, "What is trending, popular, timeless or in season, from a database (549)"),
    _spec(LIVE_TV, LiveTvProvider, "The media server's live TV channels, their guide and streams (553)"),
    _spec(
        DIGEST, MediaDigest, "The library's releases, additions and upcoming titles, for newsletters (027)"
    ),
    _spec(EDITION, MediaEdition, "A newsletter edition's figures, most watched works and pictures (#316)"),
    _spec(MENTIONS, MediaMentions, "The library titles and people a text names, for the news (#299)"),
)
