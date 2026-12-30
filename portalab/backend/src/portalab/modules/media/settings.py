"""Media settings (T002), declared to Administration. ``media.fieldPriority.<kind>.<field>`` is the shape
005's reconciler reads too (ordered source systems — a connector key like ``plex`` or one service's
``plex:<id>``); an empty list means "no preference"."""

from dataclasses import dataclass, field
from typing import Annotated, Any, Literal

from pydantic import Field

from portalab.capabilities.media_core import BASELINE
from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog

OWNER = "module:media"
PRIORITY_FIELDS = ("title", "overview", "year", "genres", "image")


def priority_key(kind: str, name: str) -> str:
    return f"media.fieldPriority.{kind}.{name}"


def threshold_key(kind: str) -> str:
    return f"media.finishedThreshold.{kind}"


@dataclass(frozen=True, slots=True)
class MediaConfig:
    poll_active_seconds: int = 15
    poll_idle_seconds: int = 60
    stale_timeout_seconds: int = 120
    progress_event_seconds: int = 60
    quota_per_period: int = 10
    quota_period: str = "week"
    match_auto_threshold: float = 0.85
    discovery_new_days: int = 30
    discovery_shelf_size: int = 20
    thresholds: dict[str, float] = field(default_factory=dict)  # per-kind overrides (0 = explicit only)
    # 027 (#2): the portal's player
    player_enabled: bool = True
    player_owner_fallback: bool = False  # members with no linked account play through the service's own
    player_max_quality: str = "original"  # the best quality members may pick (a key of QUALITIES)
    player_cast_base_url: str = ""  # 027 (#11): the portal's address as Chromecasts/Apple TVs reach it
    # issue 655: how the player's « Auto » quality behaves — careful (default), quality, or custom values
    player_auto_profile: str = "careful"
    player_auto_raise_margin: int = 60  # custom: % of the measured throughput a higher quality may use
    player_auto_lower_margin: int = 70  # custom: % of it the quality falls to when the picture stops
    player_auto_hold_seconds: int = 60  # custom: seconds on a quality before trying a higher one
    player_auto_mobile_start_kbps: int = 4_000  # custom: the highest start on a phone's network
    # #20, #21: listening to audiobooks and reading books in the portal
    listening_enabled: bool = True
    reading_enabled: bool = True
    # issue 586: a member reads and listens in the portal with their own access to the library (Grimmory)
    books_own_access_required: bool = True
    # issue 184: requests to the radio's DJ — free ones each day, then credits bought in the shop
    radio_free_requests_per_day: int = 3
    # issue 548: the Media Center's apps (the phone app /app, the TV app /tv), in beta — off until the
    # administrator opens them
    apps_enabled: bool = False
    # issue 667: where the trailers playing behind the phone app's titles come from (``BACKGROUND_SOURCES``)
    apps_trailer_source: str = "youtube"
    # issue 553: the media server's live TV channels, watched in the portal — off until the administrator
    # opens them
    livetv_enabled: bool = False
    livetv_hidden: list[str] = field(default_factory=list)  # issue 553: channels members are not offered
    # issue 625: how the metadata services' answers are kept (``lookups.py``) — in the database by default
    metadata_cache_mode: str = "long"
    metadata_cache_refresh_hours: int = 24
    metadata_cache_keep_days: int = 30


SETTINGS: dict[str, str] = {
    "poll_active_seconds": "media.playback.pollActiveSeconds",
    "poll_idle_seconds": "media.playback.pollIdleSeconds",
    "stale_timeout_seconds": "media.playback.staleTimeoutSeconds",
    "progress_event_seconds": "media.playback.progressEventSeconds",
    "quota_per_period": "media.requests.quotaPerPeriod",
    "quota_period": "media.requests.period",
    "match_auto_threshold": "media.match.autoThreshold",
    "discovery_new_days": "media.discovery.newDays",
    "discovery_shelf_size": "media.discovery.shelfSize",
    "player_enabled": "media.player.enabled",
    "player_owner_fallback": "media.player.ownerFallback",
    "player_max_quality": "media.player.maxQuality",
    "player_cast_base_url": "media.player.castBaseUrl",
    "player_auto_profile": "media.player.autoProfile",
    "player_auto_raise_margin": "media.player.autoRaiseMargin",
    "player_auto_lower_margin": "media.player.autoLowerMargin",
    "player_auto_hold_seconds": "media.player.autoHoldSeconds",
    "player_auto_mobile_start_kbps": "media.player.autoMobileStartKbps",
    "listening_enabled": "media.listening.enabled",
    "reading_enabled": "media.reading.enabled",
    "books_own_access_required": "media.books.ownAccessRequired",
    "radio_free_requests_per_day": "media.radio.freeRequestsPerDay",
    "apps_enabled": "media.apps.enabled",
    "apps_trailer_source": "media.apps.trailerSource",
    "livetv_enabled": "media.livetv.enabled",
    "livetv_hidden": "media.livetv.hiddenChannels",
    "metadata_cache_mode": "media.metadataCache.mode",
    "metadata_cache_refresh_hours": "media.metadataCache.refreshHours",
    "metadata_cache_keep_days": "media.metadataCache.keepDays",
}
_SCHEMAS: dict[str, Any] = {
    "apps_trailer_source": Literal["youtube", "plex_youtube", "plex"],
    "player_auto_profile": Literal["careful", "quality", "custom"],
    "player_auto_raise_margin": Annotated[int, Field(ge=30, le=95)],
    "player_auto_lower_margin": Annotated[int, Field(ge=30, le=95)],
    "player_auto_hold_seconds": Annotated[int, Field(ge=15, le=600)],
    "player_auto_mobile_start_kbps": Annotated[int, Field(ge=320, le=20_000)],
    "metadata_cache_mode": Literal["off", "short", "long", "complete"],
    "metadata_cache_refresh_hours": Annotated[int, Field(ge=0, le=720)],
    "metadata_cache_keep_days": Annotated[int, Field(ge=1, le=365)],
}

_DESCRIPTIONS = {
    "poll_active_seconds": "Seconds between playback polls while something is playing.",
    "poll_idle_seconds": "Seconds between playback polls when nothing is playing.",
    "stale_timeout_seconds": "Seconds without news from a source before a session is interrupted.",
    "progress_event_seconds": "Minimum seconds between two progress events of one session.",
    "quota_per_period": "Media requests each user may make per period (before extra units).",
    "quota_period": "Request quota period: day, week or month.",
    "match_auto_threshold": "Similarity above which two objects are proposed for merging (never merged "
    "automatically).",
    "discovery_new_days": "Days an object stays on the 'new' shelf.",
    "discovery_shelf_size": "Items per discovery shelf.",
    "player_enabled": "Members may watch films and series in the portal's own player (transcoded by Plex).",
    "player_owner_fallback": "Members with no linked account on the media server watch through the "
    "server's own account (their plays are then not theirs on the server).",
    "player_max_quality": "Best quality members may pick in the player: original, 20m, 12m, 10m, 8m, 6m, 4m, "
    "3m, 2m, 1500k, 720k or 320k.",
    "player_cast_base_url": "Address Chromecasts and Apple TVs fetch the stream from, when it differs "
    "from the portal's (empty: the portal's own). They refuse self-signed certificates: give an address "
    "with a valid certificate, or a plain http one on the local network.",
    "player_auto_profile": "How the player's « Auto » quality behaves: careful (raises the quality with a "
    "wide margin, once a minute at most, starts at 4 Mb/s on a phone's network), quality (closer to the "
    "connection's limit, sooner, starts at 8 Mb/s on a phone's network: sharper, more risk of a pause) or "
    "custom (the four values below).",
    "player_auto_raise_margin": "Custom « Auto »: share of the measured throughput (%) a higher quality may "
    "use before the player moves to it.",
    "player_auto_lower_margin": "Custom « Auto »: share of the measured throughput (%) the quality falls to "
    "when the picture keeps stopping.",
    "player_auto_hold_seconds": "Custom « Auto »: seconds on a quality before trying a higher one (each "
    "change restarts the stream where it was).",
    "player_auto_mobile_start_kbps": "Custom « Auto »: the highest quality (kb/s) a film starts at on a "
    "phone's network.",
    "listening_enabled": "Members may listen to audiobooks in the portal (relayed from the library, "
    "Grimmory), the player carrying on while they browse.",
    "reading_enabled": "Members may read books in the portal: EPUB, PDF and comic book archives (relayed "
    "from the library, Grimmory).",
    "books_own_access_required": "Members read and listen in the portal only once they signed in to the "
    "library with their own account (Grimmory): their position and their sessions are then theirs there too. "
    "Without it they open the book in the library itself. Off: everyone reads through the library's own "
    "account and their position stays in the portal.",
    "radio_free_requests_per_day": "Requests each member may make to the radio's DJ each day for free; "
    "beyond, a credit bought in the shop is spent per request.",
    "apps_enabled": "Members who may watch can open the Media Center's apps, in beta: the phone app (/app) "
    "and the TV app (/tv), linked from their avatar menu. Off: the links are gone and the apps are not "
    "opened.",
    "apps_trailer_source": "Where the trailers behind the phone app's titles come from: youtube, "
    "plex_youtube (Plex's own when the title has one, else YouTube's) or plex. Plex's are relayed by the "
    "portal as they are, 3 Mb/s at most: nothing is converted, but they use this server's connection.",
    "livetv_enabled": "Members who may play can watch the media server's live TV channels in the portal, the "
    "phone app and the TV app (Plex Live TV, its tuner such as Tunarr), as the server's own account.",
    "livetv_hidden": "The live TV channels members are not offered (their ids in the media server's guide).",
    "metadata_cache_mode": "How the metadata services' answers (sagas, series, people, sheets, extras) are "
    "kept: off (every page asks them), short (in memory, lost at a restart), long (in the database too) or "
    "complete (long, and the library's sagas and series asked ahead and refreshed on schedule).",
    "metadata_cache_refresh_hours": "Hours after which a kept answer is asked again, behind the page that "
    "shows it (0: at every visit).",
    "metadata_cache_keep_days": "Days a kept answer nobody opened stays in the database (long and complete).",
}


def declare_media_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {declaration.key for declaration in catalog.all()}
    defaults = MediaConfig()
    for name, key in SETTINGS.items():
        if key not in known:
            default = getattr(defaults, name)
            declare(
                scope="global",
                key=key,
                schema=_SCHEMAS.get(name, type(default)),
                default=default,
                owner=OWNER,
                description=_DESCRIPTIONS[name],
            )
    for kind, _, threshold in BASELINE:
        key = threshold_key(kind)
        if threshold is not None and key not in known:
            declare(
                scope="global",
                key=key,
                schema=float,
                default=threshold,
                owner=OWNER,
                description=f"Share of a {kind} after which it counts as finished.",
            )
        for name in PRIORITY_FIELDS:
            key = priority_key(kind, name)
            if key not in known:
                declare(
                    scope="global",
                    key=key,
                    schema=list[str],
                    default=[],
                    owner=OWNER,
                    description=f"Source priority for the {name} of a {kind} (first wins).",
                )


# issue 478: which of a title's ratings a household profile is held to — the order its releases count in
# (the TV's, the platforms' and discs', the cinema's: the first known wins, the strictest within it), or the
# strictest of them all; « home viewing first » by default
RATING_ORDER_KEY = "media.ratings.order"
RATING_ORDERS = (
    "tv,home,cinema",
    "tv,cinema,home",
    "home,tv,cinema",
    "home,cinema,tv",
    "cinema,tv,home",
    "cinema,home,tv",
    "strictest",
)
RatingOrder = Literal[
    "tv,home,cinema",
    "tv,cinema,home",
    "home,tv,cinema",
    "home,cinema,tv",
    "cinema,tv,home",
    "cinema,home,tv",
    "strictest",
]


# issue 478: other countries whose ratings count too — the strictest of them and the portal's country's wins
# (each one rated by the same order; a country that does not rate a title does not count)
ALSO_COUNTRIES_KEY = "media.ratings.alsoCountries"
RatingCountry = Literal["FR", "DE", "GB", "US", "ES", "IT", "BE", "CH", "NL", "CA", "AU"]


def declare_rating_order(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    if RATING_ORDER_KEY not in {declaration.key for declaration in catalog.all()}:
        declare(
            scope="global",
            key=RATING_ORDER_KEY,
            schema=RatingOrder,
            default=RATING_ORDERS[0],
            owner=OWNER,
            description="Which of a title's age ratings a household profile is held to: the order its "
            "releases count in (TV, video and streaming, cinema — the first known wins), or the strictest.",
        )
    if ALSO_COUNTRIES_KEY not in {declaration.key for declaration in catalog.all()}:
        declare(
            scope="global",
            key=ALSO_COUNTRIES_KEY,
            schema=list[RatingCountry],
            default=[],
            owner=OWNER,
            description="Other countries whose age ratings count too: a household profile is held to the "
            "strictest of theirs and the portal's country's (a country that does not rate a title does not "
            "count).",
        )


# what each member chooses (``/me/preferences``) — issue 190: of their taste
USER_SETTINGS = (
    ("media.taste.useHistory", bool, True, "Draw your taste from what you watched, listened to and read."),
    # issue 667: the administrator's value is the default, each member's switch (on every title's page) wins
    (
        "media.apps.backgroundTrailers",
        bool,
        False,
        "In the phone app, a title's trailer plays silently behind its page when YouTube has one, instead of "
        "its images taking turns. The browser then reaches YouTube as the page opens (its privacy-enhanced "
        "player). Each member may choose otherwise, from any title's page.",
    ),
)


def declare_media_user_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {declaration.key for declaration in catalog.all()}
    for key, schema, default, description in USER_SETTINGS:
        if key not in known:
            declare(
                scope="global",
                key=key,
                schema=schema,
                default=default,
                user_overridable=True,
                owner=OWNER,
                description=description,
            )


declare_media_settings()
declare_media_user_settings()
declare_rating_order()
