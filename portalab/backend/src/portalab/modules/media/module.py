"""Media module facade (spec 024)."""

import contextlib
import os
from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from functools import partial
from typing import Any
from uuid import UUID

from sqlalchemy import func, select

from portalab.capabilities.activity import CAPABILITY as ACTIVITY
from portalab.capabilities.administration import BACKUP_LEFT_OUT_CAPABILITY
from portalab.capabilities.ai import AIToolRegistry, default_ai_tools
from portalab.capabilities.conduct import LIMITS
from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.content import CalendarSourceRegistry, default_calendar_sources
from portalab.capabilities.dashboard import WidgetRegistry, default_widgets
from portalab.capabilities.events import (
    ConsumerRegistry,
    EventTypeRegistry,
    default_consumers,
    default_event_types,
)
from portalab.capabilities.i18n import RESOLVER as I18N_RESOLVER
from portalab.capabilities.i18n import LocaleContext
from portalab.capabilities.media import (
    ACTIVITY_HISTORY,
    DIGEST,
    EDITION,
    ISSUE_BRIDGE,
    LIBRARY,
    MENTIONS,
    METADATA,
    REQUESTS,
)
from portalab.capabilities.media_core import (
    CARD_SOURCES,
    CATALOG,
    GAME_SOURCES,
    HISTORY,
    LIBRARY_MATCH,
    QUOTA,
    RADIO_CREDITS,
    RECOMMENDATIONS,
    RESCUES,
    SIGN_IN_POSTERS,
    TECHNICAL_SHEETS,
    DetailBlockRegistry,
    MediaTypeRegistry,
    default_detail_blocks,
    default_media_types,
    register_baseline,
)
from portalab.capabilities.navigation.attention import ATTENTION
from portalab.capabilities.notifications import NOTIFY, CategoryRegistry, declare_category, default_categories
from portalab.capabilities.observability import (
    Check,
    CheckResult,
    ObservableRegistry,
    ObservedComponent,
    default_observables,
)
from portalab.capabilities.privacy_participants import ERASURE_CAPABILITY, EXPORT_CAPABILITY
from portalab.capabilities.progression_reset import CAPABILITY as PROGRESSION_RESET
from portalab.capabilities.record_sink import SinkRegistry, default_sinks
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.retention import RetentionTarget, default_retention_targets
from portalab.capabilities.retro import GAME_SOURCE
from portalab.capabilities.search import SearchRegistry, default_search
from portalab.capabilities.service_signals import default_signals
from portalab.core.audit_port import AuditSink
from portalab.core.authz_port import Authorizer, Principal
from portalab.core.blobstore import BlobStore
from portalab.core.db import Database
from portalab.core.event_port import EventPublisher
from portalab.core.jobs.periodic import register_periodic
from portalab.core.jobs.queue import BULK_QUEUE, enqueue
from portalab.core.jobs.registry import JobRegistry
from portalab.core.secrets import SecretBox
from portalab.core.time import Clock, utc_now
from portalab.core.visibility_port import VisibilityFilter
from portalab.modules.media import permissions as _permissions  # noqa: F401 — declares permissions
from portalab.modules.media import settings as _settings  # noqa: F401 — declares settings
from portalab.modules.media.attention import DevicesAttention, FeedAttention, RequestsAttention
from portalab.modules.media.availability.service import AvailabilityService
from portalab.modules.media.backup import CATCH_UP_JOB, MediaLeftOut
from portalab.modules.media.board import PlaysBoard
from portalab.modules.media.books.access import LibraryAccessService
from portalab.modules.media.books.service import BookService
from portalab.modules.media.cards import MediaCardSources
from portalab.modules.media.catalog import CatalogPort, CatalogQuery
from portalab.modules.media.cleanup import CleanupService
from portalab.modules.media.connections.origins import Origins
from portalab.modules.media.connections.service import Connections
from portalab.modules.media.databases import DatabaseTitles
from portalab.modules.media.discovery.charts import Charts
from portalab.modules.media.discovery.rails import Rails
from portalab.modules.media.discovery.shelves import Discovery
from portalab.modules.media.events import register_event_types
from portalab.modules.media.extras import MediaExtrasService
from portalab.modules.media.feed import Feed, game_title
from portalab.modules.media.fields.resolver import FieldResolver
from portalab.modules.media.games import MediaGameSources
from portalab.modules.media.history.projection import HistoryProjection
from portalab.modules.media.identity.resolver import IdentityResolver
from portalab.modules.media.images.service import JOB as IMAGE_JOB
from portalab.modules.media.images.service import ImageService
from portalab.modules.media.insights.aggregate import JOB as AGGREGATE_JOB
from portalab.modules.media.insights.aggregate import ActivityAggregator
from portalab.modules.media.insights.calendar_source import MediaReleaseCalendarSource
from portalab.modules.media.insights.deep import DeepInsights
from portalab.modules.media.insights.digest import LibraryDigest, LibraryEdition
from portalab.modules.media.insights.enrich import JOB as ENRICH_JOB
from portalab.modules.media.insights.enrich import MetadataEnricher
from portalab.modules.media.insights.ingest import JOB as ACTIVITY_JOB
from portalab.modules.media.insights.ingest import ActivityIngestor
from portalab.modules.media.insights.library import LibraryInsights
from portalab.modules.media.insights.portal import PortalActivity
from portalab.modules.media.insights.rewards import REVIEW_JOB, HistoryRewards
from portalab.modules.media.insights.stats import InsightsQuery
from portalab.modules.media.insights.storage import StorageInsights
from portalab.modules.media.insights.upcoming import Upcoming
from portalab.modules.media.insights.versus import VersusInsights
from portalab.modules.media.issue_bridge import MediaIssueBridge
from portalab.modules.media.library_match import MediaLibraryMatch
from portalab.modules.media.links.accounts import AccountMatching
from portalab.modules.media.links.service import UserLinkService
from portalab.modules.media.live_sittings import LiveSittings
from portalab.modules.media.livetv import LiveTv
from portalab.modules.media.lookups import MODES, Lookups, Policy
from portalab.modules.media.measures.service import CATEGORY as MEASURE
from portalab.modules.media.measures.service import Measures
from portalab.modules.media.mentions import LibraryMentions
from portalab.modules.media.models import MatchCandidate, PlaybackSession, SourceItem
from portalab.modules.media.observability import log, metrics
from portalab.modules.media.participant import MediaParticipant
from portalab.modules.media.people import People, Profiles
from portalab.modules.media.playback.poller import JOB as POLL_JOB
from portalab.modules.media.playback.poller import PlaybackPoller
from portalab.modules.media.player.service import PlayerService
from portalab.modules.media.providers.ai_tools import MediaAiTools
from portalab.modules.media.providers.insight_widgets import (
    DOWNLOADS_WIDGET,
    LEAVING_WIDGET,
    LIVING_WALL,
    MY_SOON,
    NEXT_RELEASES,
    ON_THIS_DAY,
    POSTER_WALL,
    RECENT_RELEASES,
    RECENTLY_ADDED,
    RECENTLY_REQUESTED,
    SERVER_PLAYING,
    DownloadsWidget,
    LeavingWidget,
    LivingWallWidget,
    MySoonWidget,
    NextReleasesWidget,
    OnThisDayWidget,
    PosterWallWidget,
    RecentlyAddedWidget,
    RecentlyRequestedWidget,
    ServerPlayingWidget,
    ShuffleWidget,
    StatsWidget,
    TopWidget,
    UpcomingWidget,
)
from portalab.modules.media.providers.insight_widgets import SHUFFLE as SHUFFLE_WIDGET
from portalab.modules.media.providers.insight_widgets import STATS as STATS_WIDGET
from portalab.modules.media.providers.insight_widgets import TOP as TOP_WIDGET
from portalab.modules.media.providers.insight_widgets import UPCOMING as UPCOMING_WIDGET
from portalab.modules.media.providers.ports import HistoryReader, MediaActivityAttributes
from portalab.modules.media.providers.search import (
    ACTIONS,
    MediaResolver,
    MediaSearchProvider,
    PeopleSearchProvider,
    RequestableSearchProvider,
)
from portalab.modules.media.providers.summary import MediaChanges
from portalab.modules.media.providers.taste_widgets import FOR_YOU, TASTE, ForYouWidget, TasteWidget
from portalab.modules.media.providers.widgets import (
    CONTINUE,
    RECENT,
    ContinueWidget,
    RecentWidget,
    RequestsWidget,
)
from portalab.modules.media.providers.widgets import (
    REQUESTS as REQUESTS_WIDGET,
)
from portalab.modules.media.radio import RADIO_WIDGET, RadioService, RadioWidget
from portalab.modules.media.ratings.cnc import CncVisas
from portalab.modules.media.region import system_language
from portalab.modules.media.requests.discovery import RequestableCatalog
from portalab.modules.media.requests.insights import RequestInsights
from portalab.modules.media.requests.journey import RequestJourney
from portalab.modules.media.requests.moderation import RequestModeration
from portalab.modules.media.requests.quota import RequestQuota
from portalab.modules.media.requests.service import Requests, RequestSink
from portalab.modules.media.requests.watched import LeavingWatched, RequestWatched
from portalab.modules.media.reset import MediaReset
from portalab.modules.media.restrictions import GatedSearch, GatedWidget, TitleGate
from portalab.modules.media.retro_games import LibraryGames
from portalab.modules.media.reviews.service import ReviewService
from portalab.modules.media.sections.service import Sections
from portalab.modules.media.settings import (
    PRIORITY_FIELDS,
    SETTINGS,
    MediaConfig,
    priority_key,
    threshold_key,
)
from portalab.modules.media.sign_in_wall import SignInWall
from portalab.modules.media.signals import register_media_signals
from portalab.modules.media.sink.library import CatalogWriter, LibrarySink
from portalab.modules.media.taste.guide import MoodGuide
from portalab.modules.media.taste.mood import MoodFinder
from portalab.modules.media.taste.service import TasteRecommender, TasteService
from portalab.modules.media.technical import MediaTechnicalSheets
from portalab.modules.media.untangle import KindUntangler
from portalab.modules.media.watchparty.calendar import WatchPartyCalendarSource
from portalab.modules.media.watchparty.service import WatchParties

OWNER = "module:media"
CATEGORIES = (
    ("media.available", "media:category.available", ("portal", "email")),
    ("media.request_updated", "media:category.request_updated", ("portal",)),
    ("media.new_in_library", "media:category.new_in_library", ("portal",)),
    ("media.feed", "media:category.feed", ("portal",)),  # #299: what arrived in « Mon fil »
    ("media.watchparty", "media:category.watchparty", ("portal",)),  # spec 033: watch parties
    # issue 631: a member's own access to a library ended (signed out there) — sign in again
    ("media.library_access", "media:category.library_access", ("portal", "email")),
)


class MediaModule:
    def __init__(
        self,
        database: Database,
        events: EventPublisher,
        audit: AuditSink,
        capabilities: CapabilityRegistry,
        authorizer: Authorizer,
        *,
        blobs: BlobStore | None = None,
        visibility: VisibilityFilter | None = None,
        clock: Clock | None = None,
        event_types: EventTypeRegistry = default_event_types,
        consumers: ConsumerRegistry = default_consumers,
        sinks: SinkRegistry = default_sinks,
        types: MediaTypeRegistry = default_media_types,
        blocks: DetailBlockRegistry = default_detail_blocks,
        widgets: WidgetRegistry = default_widgets,
        calendar: CalendarSourceRegistry = default_calendar_sources,
        search: SearchRegistry = default_search,
        categories: CategoryRegistry = default_categories,
        observables: ObservableRegistry = default_observables,
        player_key: bytes | None = None,
        assistant_tools: AIToolRegistry = default_ai_tools,
        secret_box: SecretBox | None = None,
    ) -> None:
        self.assistant_tools = assistant_tools  # issue 171: the assistant's media tools
        self.database = database
        self.events = events
        self.audit = audit
        self.capabilities = capabilities
        self.authorizer = authorizer
        self.clock = clock
        # #373: the books and games the library lacks, from the book and game databases
        self.database_titles = DatabaseTitles(capabilities, database)
        self.config = MediaConfig()
        self.event_types = event_types
        self.consumers = consumers
        self.sinks = sinks
        self.types = types
        self.blocks = blocks
        self.widgets = widgets
        self.search = search
        self.categories = categories
        self.observables = observables
        self.images = ImageService(database, capabilities, blobs, clock=clock)
        self.identity = IdentityResolver(lambda: self.config.match_auto_threshold)
        self.fields = FieldResolver(self.priorities)
        self.writer = CatalogWriter(
            database, events, self.identity, self.fields, clock=clock, on_image=self.images.schedule
        )
        self.library = LibrarySink(self.writer, types, clock=clock)
        self.untangler = KindUntangler(database, self.writer, types, clock=clock)  # #612
        self.links = UserLinkService(database, capabilities, clock=clock)
        self.accounts = AccountMatching(database, capabilities, clock=clock)
        self.poller = PlaybackPoller(
            database,
            events,
            capabilities,
            self.links,
            lambda: self.config,
            self.threshold,
            credits=self.credits_start,  # #101: a play is finished at its end credits
            clock=clock,
        )
        self.history = HistoryProjection(database, events, clock=clock)
        # #94: a finished play the live watch missed (seen in a service's history) still counts
        self.history_rewards = HistoryRewards(
            database, events, self.threshold, credits=self.credits_start, clock=clock
        )
        self.quota = RequestQuota(database, lambda: self.config, clock=clock)
        self.requests = Requests(
            database, events, capabilities, self.quota, self.links, clock=clock, faces=self.request_face
        )
        self.request_sink = RequestSink(self.requests)
        self.gate = TitleGate(database, capabilities)  # 032: a household profile's age rating
        self.cnc = CncVisas(database)  # issue 478: the CNC's visas, a film's French classification in full
        self.gate.cnc = self.cnc
        self.catalog = CatalogQuery(database, authorizer, self.gate)
        self.catalog_port = CatalogPort(self.catalog)
        self.people = People(database)  # #92: the people behind the titles
        # #624, #625: what the metadata services tell (sagas, series, people, sheets, extras), kept as the
        # administrator chose
        self.lookups = Lookups(capabilities, database, self._lookup_policy, clock=clock)
        self.profiles = Profiles(capabilities, self.lookups)  # #92: what the services know of them
        self._ahead_at: datetime | None = None  # #625: when the library's collections were last asked ahead
        self.availability = AvailabilityService(database, capabilities, clock=clock)
        self.sections = Sections(
            database,
            capabilities,
            authorizer,
            self.catalog,
            self.availability,
            blocks,
            visibility=visibility,
            clock=clock,
        )
        self.discovery = Discovery(database, capabilities, self.history, lambda: self.config, clock=clock)
        # issue 190: each member's taste, and the recommendations made from it (with their reasons)
        self.taste = TasteService(database, capabilities, clock=clock)
        # issue 647: « Une envie ? » — a wish in a sentence, up to five titles the assistant picks
        self.mood = MoodFinder(database, self.taste, self.gate, capabilities)
        self.mood_guide = MoodGuide(self.mood)
        # #355: members' reviews of what they watched, read, listened to or played
        self.reviews = ReviewService(database, events, capabilities, visibility=visibility, clock=clock)
        # #299: « Mon fil »; issue 501: a game the library lacks followed by its sheet
        self.feed = Feed(database, self.people, clock=clock, sheet_title=partial(game_title, capabilities))
        self.recommender = TasteRecommender(self.taste)
        # spec 033: choosing together, by swiping, a film or a series of the libraries
        self.watch_parties = WatchParties(
            database, events, capabilities, self.gate, visibility=visibility, clock=clock
        )
        self.history_reader = HistoryReader(database, visibility)
        self.widget_visibility = visibility
        # 027: Telemetra-style statistics, metadata enrichment and release calendars
        self.ingestor = ActivityIngestor(database, capabilities, clock=clock)
        self.aggregator = ActivityAggregator(database)
        self.enricher = MetadataEnricher(
            database, capabilities, self.language, blobs=blobs, clock=clock, lookups=self.lookups
        )
        self.gate.briefs = self.enricher  # issue 478: titles outside the library rated too
        self.insights = InsightsQuery(database, clock=clock)
        self.library_insights = LibraryInsights(database, clock=clock)  # 652: the libraries' own
        self.deep_insights = DeepInsights(database, clock=clock)  # 027: the statistics' tabs
        self.upcoming = Upcoming(database, capabilities, clock=clock)
        self.calendar = calendar
        self.request_insights = RequestInsights(
            database, capabilities, self.upcoming, clock=clock, enricher=self.enricher, visibility=visibility
        )
        self.journey = RequestJourney(  # 027: a title's request journey (media page)
            database, capabilities, self.catalog, self.request_insights, clock=clock
        )
        self.cleanup = CleanupService(database, capabilities, clock=clock)  # #57: Maintainerr's deletions
        # issue 168: the homelab's radio (SUB/WAVE); 184: free requests each day, then credits
        self.radio = RadioService(capabilities, database, lambda: self.config, clock=clock, events=events)
        self.requestable = RequestableCatalog(database, capabilities)  # #4: what one can ask for (Seerr)
        self.rails = Rails(database, self.taste, clock=clock)  # issue 629: « Discover »'s rails made for me
        self.charts = Charts(database, capabilities)  # issue 549: trending, popular, timeless, the season's
        self.moderation = RequestModeration(self.requests)  # #4: administrators approve or decline
        self.ai_tools = MediaAiTools(  # issue 171: offered to the assistant, with a title's journey
            self.catalog,
            self.history_reader,
            self.discovery,
            self.journey,
            clock=clock,
            cleanup=self.cleanup,
            sections=self.sections,
            suggest=self._suggest,
        )
        # 027 (#2): the portal's player (its stream tickets are signed with a key of the portal's secret)
        self.extras = MediaExtrasService(
            database, capabilities, blobs=blobs, lookups=self.lookups
        )  # issue 465
        self.live_sittings = LiveSittings(database, clock)  # issue 558: the portal's live TV, watched now
        self.player = PlayerService(
            database,
            capabilities,
            lambda: self.config,
            player_key or os.urandom(32),
            events=events,  # #103: a title cast to a TV is the member's event
            clock=clock,
            extras=self.extras,  # issue 465: a title's extras played through it
            live=self.live_sittings,
        )
        # issue 553: the media server's live TV, its streams under the player's tickets
        self.livetv = LiveTv(
            capabilities,
            self.player.key,
            self.livetv_enabled,
            lambda: self.config.player_enabled,
            self.livetv_hidden,
            self.player.qualities,
            clock=clock,
            sittings=self.live_sittings,
        )
        # #20, #21: listening and reading in the portal (their tickets: another key of the same secret)
        self.books = BookService(
            database,
            events,
            capabilities,
            lambda: self.config,
            player_key or os.urandom(32),
            threshold=self.threshold,  # #386: finished where the administrator says, as everywhere
            clock=clock,
        )
        # issue 586: each member's own access to the libraries (their tokens kept encrypted)
        self.access = LibraryAccessService(database, capabilities, self.links, secret_box, clock=clock)
        self.books.access = self.access
        self.server_playing = ServerPlayingWidget(
            database,
            clock,
            self.enricher,
            visibility=visibility,  # issue 547: who watches, as each member allows
            capabilities=capabilities,
            live=self.live_sittings,  # issue 558: and what plays in the portal itself
            livetv=self.livetv,
            radio=self.radio,
        )
        self.board = PlaysBoard(database, capabilities, clock=clock)  # issue 671
        # issue 682: from where and with what the members watch, and what deserves an administrator's look
        self.origins = Origins(database, capabilities, player_key or os.urandom(32), clock=clock)
        self.ingestor.origins = self.origins
        self.connections = Connections(database, capabilities, clock=clock)
        self.measures = Measures(  # issue 684
            database, capabilities, authorizer, self.requests.service_quotas, self.accounts, clock=clock
        )
        self.storage_insights = StorageInsights(database, capabilities, clock=clock)
        self.versus_insights = VersusInsights(database, self.storage_insights, clock=clock)

    # --- configuration ---------------------------------------------------------------------------------
    def _config_reader(self) -> Any | None:
        try:
            providers = self.capabilities.system_providers(CONFIG)
        except Exception:
            return None
        return providers[0].provider if providers else None

    async def _live_setting(self, name: str) -> bool:
        reader = self._config_reader()
        if reader is None:
            return bool(getattr(self.config, name))
        try:
            return bool((await reader.get(SETTINGS[name])).value)
        except Exception:
            return bool(getattr(self.config, name))

    async def livetv_hidden(self) -> set[str]:
        """Issue 553: the channels the administrator does not offer members — read when asked."""
        reader = self._config_reader()
        try:
            value = (
                (await reader.get(SETTINGS["livetv_hidden"])).value if reader else self.config.livetv_hidden
            )
        except Exception:
            value = self.config.livetv_hidden
        return {str(v) for v in value or []}

    async def livetv_enabled(self) -> bool:
        """Issue 553: whether live TV is open — read when asked, as the apps' switch."""
        return await self._live_setting("livetv_enabled")

    async def apps_enabled(self) -> bool:
        """Issue 548: whether the Media Center's apps are open — read when asked, so the administrator's
        switch counts at once (the cached configuration is refreshed at start-up)."""
        return await self._live_setting("apps_enabled")

    async def trailer_source(self) -> str:
        """Issue 667: where the trailers behind the titles' pages come from — read when asked."""
        reader = self._config_reader()
        if reader is None:
            return self.config.apps_trailer_source
        try:
            return str((await reader.get(SETTINGS["apps_trailer_source"])).value)
        except Exception:
            return self.config.apps_trailer_source

    async def priorities(self, kind: str) -> dict[str, list[str]]:
        reader = self._config_reader()
        if reader is None:
            return {}
        out: dict[str, list[str]] = {}
        for name in PRIORITY_FIELDS:
            try:
                value = (await reader.get(priority_key(kind, name))).value
            except Exception:  # noqa: S112 — undeclared kind/field: no preference
                continue
            if isinstance(value, list) and value:
                out[name] = [str(v) for v in value]
        return out

    async def language(self) -> str:
        """The portal's system language (issue 438: « fr-FR », metadata is fetched in it), else its
        formatting locale."""
        return await system_language(self.capabilities)

    async def _suggest(self, principal: Principal, wish: str) -> list[tuple[Any, str]]:
        """Issue 647: « Une envie ? » for the assistant — up to five titles for a wish, each with why."""
        user = principal.acting_for or principal.user_id
        if user is None:
            return []
        answer = await self.mood.find(
            principal, user, wish, await self.member_language(principal), feature=False
        )
        return [(pick.work, pick.why) for pick in answer.picks]

    async def member_language(self, principal: Principal) -> str:
        """#4: the member's own language (what they read the portal in), else the portal's."""
        with contextlib.suppress(Exception):
            providers = self.capabilities.system_providers(I18N_RESOLVER)
            if providers and principal.user_id is not None:
                ctx = await providers[0].provider.for_user(principal.acting_for or principal.user_id)
                if isinstance(ctx, LocaleContext) and ctx.language:
                    return str(ctx.language)
        return await self.language()

    async def request_face(
        self, kind: str, title: str, creators: Sequence[str], details: Mapping[str, str]
    ) -> dict[str, str] | None:
        """#379: a requested book's, game's cover and sheet — looked for in the edition's language the
        member told, else the portal's."""
        told = str(details.get("language") or "").strip().lower()
        language = told if 2 <= len(told) <= 3 and told.isalpha() else await self.language()
        return await self.database_titles.face(kind, title, creators, language)

    async def credits_start(self, object_id: UUID) -> float | None:
        """#101: where a title's end credits begin (the player asks its media server)."""
        return await self.player.credits_start(object_id)

    def threshold(self, kind: str) -> float | None:
        if kind in self.config.thresholds:
            value = self.config.thresholds[kind]
            return value if value > 0 else None
        media_type = self.types.get(kind)
        return media_type.finished_threshold if media_type is not None else 0.9

    def _lookup_policy(self) -> Policy:
        """Issue 625: how the metadata services' answers are kept, as the administrator chose."""
        mode = self.config.metadata_cache_mode
        return Policy(
            mode=mode if mode in MODES else "long",
            refresh_hours=self.config.metadata_cache_refresh_hours,
            keep_days=self.config.metadata_cache_keep_days,
        )

    async def _lookups_ahead(self) -> None:
        """Issue 625, « complete »: the library's sagas, series and franchises asked ahead, once a refresh
        period (six hours at least) — a budget of service calls per run, the walk carried on at the next."""
        policy = self._lookup_policy()
        if policy.mode != "complete":
            return
        now = utc_now(self.clock)
        if self._ahead_at is not None and now - self._ahead_at < timedelta(
            hours=max(policy.refresh_hours, 6)
        ):
            return
        # the collection pages' own lookups (the API layer imports this module: imported when run)
        from portalab.modules.media.api.collections import ahead

        if await ahead(self):
            self._ahead_at = now

    async def refresh_config(self) -> None:
        reader = self._config_reader()
        if reader is None:
            return
        try:
            values = {name: (await reader.get(key)).value for name, key in SETTINGS.items()}
            thresholds: dict[str, float] = {}
            for media_type in self.types.all():
                try:
                    thresholds[media_type.kind] = float(
                        (await reader.get(threshold_key(media_type.kind))).value
                    )
                except Exception:  # noqa: S112 — kinds without a threshold setting keep the registry value
                    continue
            self.config = replace(self.config, **values, thresholds=thresholds)
        except Exception:
            log.warning("media configuration not refreshed")

    # --- registration ----------------------------------------------------------------------------------
    def register(self) -> None:
        self.ai_tools.register(self.assistant_tools)
        register_media_signals(default_signals)  # issue 122: the plays under way, for automations
        if not any(p.instance_ref == "media" for p in self.capabilities.system_providers(ATTENTION)):
            # #98: what waits for an administrator here — a badge on the navigation
            self.capabilities.provide(
                ATTENTION,
                RequestsAttention(self.database, self.authorizer),
                instance_ref="media",
                owner=OWNER,
            )
        if not any(p.instance_ref == "media.feed" for p in self.capabilities.system_providers(ATTENTION)):
            # #299: what arrived for a member since they last read « Mon fil »
            self.capabilities.provide(
                ATTENTION, FeedAttention(self.feed, self.capabilities), instance_ref="media.feed", owner=OWNER
            )
        if not any(p.instance_ref == "media.devices" for p in self.capabilities.system_providers(ATTENTION)):
            self.capabilities.provide(
                ATTENTION, DevicesAttention(self.connections), instance_ref="media.devices", owner=OWNER
            )
        register_baseline(self.types, OWNER)
        if self.calendar.get(MediaReleaseCalendarSource.kind) is None:  # 027: releases in the calendar
            self.calendar.register(MediaReleaseCalendarSource(self.upcoming), owner=OWNER)
        if self.calendar.get(WatchPartyCalendarSource.kind) is None:  # spec 033: my watch parties
            self.calendar.register(WatchPartyCalendarSource(self.watch_parties), owner=OWNER)
        if not self.capabilities.system_providers(MENTIONS):  # #299: the news linked to the library
            self.capabilities.provide(
                MENTIONS, LibraryMentions(self.database), instance_ref="media", owner=OWNER
            )
        if not self.capabilities.system_providers(ISSUE_BRIDGE):  # #619: problems kept in step with Seerr
            self.capabilities.provide(
                ISSUE_BRIDGE, MediaIssueBridge(self.database), instance_ref="media", owner=OWNER
            )
        if not self.capabilities.system_providers(DIGEST):  # 027: the newsletters' source
            self.capabilities.provide(
                DIGEST,
                LibraryDigest(self.database, self.upcoming, self.clock),
                instance_ref="media",
                owner=OWNER,
            )
        if not self.capabilities.system_providers(EDITION):  # #316: the self-writing newsletters' figures
            self.capabilities.provide(
                EDITION,
                LibraryEdition(
                    self.database, self.insights, self.images, self.enricher, self.clock, self.capabilities
                ),
                instance_ref="media",
                owner=OWNER,
            )
        if not self.capabilities.system_providers(GAME_SOURCE):  # 419: the games the retro module plays
            self.capabilities.provide(
                GAME_SOURCE, LibraryGames(self.database, self.gate), instance_ref="media", owner=OWNER
            )
        register_event_types(self.event_types)
        for capability, sink in ((LIBRARY, self.library), (REQUESTS, self.request_sink)):
            if self.sinks.get(capability) is None:
                self.sinks.register(capability, sink, owner=OWNER)
        # 027: history and metadata are pulled by the module, yet synced from the services page like the rest
        for capability, driver in ((ACTIVITY_HISTORY, self.ingestor), (METADATA, self.enricher)):
            if self.sinks.driver(capability) is None:
                self.sinks.register_driver(capability, driver, owner=OWNER)
        ports: tuple[tuple[str, Any], ...] = (
            (CATALOG, self.catalog_port),
            (HISTORY, self.history_reader),
            (QUOTA, self.quota),
            (RESCUES, self.cleanup),
            (RADIO_CREDITS, self.radio),
            (CARD_SOURCES, MediaCardSources(self.database, self.capabilities, self.enricher)),  # issue 229
            (GAME_SOURCES, MediaGameSources(self.database, self.capabilities, self.enricher)),  # issue 265
            (TECHNICAL_SHEETS, MediaTechnicalSheets(self.database, self.capabilities, self.journey)),  # #354
            (LIBRARY_MATCH, MediaLibraryMatch(self.database)),  # issue 363: a title asked for, in the library
            (
                SIGN_IN_POSTERS,
                SignInWall(self.database, self.gate, self.images),
            ),  # issue 545: the sign-in wall
            (RECOMMENDATIONS, self.recommender),
            (ACTIVITY, MediaActivityAttributes(self.database)),
            (LIMITS, self.measures),  # issue 684
        )
        for name, provider in ports:
            if not any(p.instance_ref == "media" for p in self.capabilities.system_providers(name)):
                self.capabilities.provide(name, provider, instance_ref="media", owner=OWNER)
        participant = MediaParticipant(self.database)
        for capability in (ERASURE_CAPABILITY, EXPORT_CAPABILITY):
            if not any(p.instance_ref == "media" for p in self.capabilities.system_providers(capability)):
                self.capabilities.provide(capability, participant, instance_ref="media", owner=OWNER)
        if not any(
            p.instance_ref == "media" for p in self.capabilities.system_providers(BACKUP_LEFT_OUT_CAPABILITY)
        ):  # issue 569: covers left out of a restored backup are fetched again at once
            self.capabilities.provide(
                BACKUP_LEFT_OUT_CAPABILITY, MediaLeftOut(), instance_ref="media", owner=OWNER
            )
        if not any(p.instance_ref == "media" for p in self.capabilities.system_providers(PROGRESSION_RESET)):
            # issue 557: what the shop credited and is not spent goes with the purchases
            self.capabilities.provide(
                PROGRESSION_RESET, MediaReset(clock=self.clock), instance_ref="media", owner=OWNER
            )
        default_retention_targets.register(
            RetentionTarget(
                "media.playback_sessions",
                "media.playback_sessions",
                "activity",
                "updated_at",
                "delete",
                OWNER,
                window=lambda: timedelta(days=90),
            )
        )
        for consumer in (
            self.history.consumer(),
            RequestWatched(self.database, self.events).consumer(),
            LeavingWatched(self.database, self.events, self.cleanup).consumer(),  # issue 228
            PortalActivity(self.database, clock=self.clock).consumer(),  # #282
        ):
            if self.consumers.get(consumer.name) is None:
                self.consumers.register(consumer)
        widgets: tuple[tuple[Any, Any], ...] = (
            (CONTINUE, ContinueWidget(self.history, self.clock, self.enricher, self.player)),
            (RECENT, RecentWidget(self.discovery, self.clock)),
            (REQUESTS_WIDGET, RequestsWidget(self.requests, self.clock)),
            (STATS_WIDGET, StatsWidget(self.database, self.insights, self.clock)),
            (RECENTLY_ADDED, RecentlyAddedWidget(self.database, self.clock)),
            (RECENT_RELEASES, RecentlyAddedWidget(self.database, self.clock, released=True)),
            (RECENTLY_REQUESTED, RecentlyRequestedWidget(self.database, self.clock, self.enricher)),
            (UPCOMING_WIDGET, UpcomingWidget(self.database, self.upcoming, self.clock, self.enricher)),
            (TOP_WIDGET, TopWidget(self.database, self.insights, self.clock)),
            (MY_SOON, MySoonWidget(self.database, self.request_insights, self.clock, self.enricher)),
            (
                DOWNLOADS_WIDGET,
                DownloadsWidget(self.database, self.request_insights, self.clock, self.enricher),
            ),
            (LEAVING_WIDGET, LeavingWidget(self.database, self.cleanup, self.clock)),
            (NEXT_RELEASES, NextReleasesWidget(self.database, self.upcoming, self.clock, self.enricher)),
            (POSTER_WALL, PosterWallWidget(self.database, self.insights, self.clock)),
            (SHUFFLE_WIDGET, ShuffleWidget(self.database, self.clock)),
            (RADIO_WIDGET, RadioWidget(self.radio, self.clock)),
            (LIVING_WALL, LivingWallWidget(self.database, self.clock)),
            (
                SERVER_PLAYING,
                self.server_playing,
            ),
            (ON_THIS_DAY, OnThisDayWidget(self.database, self.clock, self.enricher)),
            (FOR_YOU, ForYouWidget(self.database, self.taste, self.clock)),  # issue 190
            (TASTE, TasteWidget(self.database, self.taste, self.clock)),
        )
        for definition, widget in widgets:
            if self.widgets.get(definition.key) is None:
                self.widgets.register(definition, GatedWidget(widget, self.gate), owner=OWNER)
        if not any(p.kind == "media" for p in self.widgets.summaries()):  # 027: since your last visit
            self.widgets.register_summary(MediaChanges(self.database, self.authorizer), owner=OWNER)
        if self.search.provider("request") is None:  # #4: « Ask for it » in the search
            self.search.register(
                RequestableSearchProvider(
                    self.requestable,
                    self.authorizer,
                    self.language,
                    self.database_titles,  # #373: books and games too
                    self.member_language,
                ),
                owner=OWNER,
            )
        if self.search.provider("person") is None:  # #92: actors, directors, authors… a section of their own
            self.search.register(PeopleSearchProvider(self.people, self.authorizer), owner=OWNER)
        if self.search.provider("media") is None:
            self.search.register(
                GatedSearch(MediaSearchProvider(self.catalog, self.authorizer), self.gate), owner=OWNER
            )
            self.search.register_resolver(MediaResolver(self.catalog_port), owner=OWNER)
            for action in ACTIONS:
                self.search.register_action(action, owner=OWNER)
        for key, label, channels in CATEGORIES:
            if self.categories.get(key) is None:
                declare_category(key, OWNER, label, default_channels=channels, registry=self.categories)
        if self.categories.get(MEASURE) is None:  # issue 684: nobody turns off what is decided about them
            declare_category(
                MEASURE,
                OWNER,
                "media:category.measure",
                mandatory_channels=("portal",),
                user_mutable=False,
                registry=self.categories,
            )
        self.observables.declare(
            ObservedComponent(
                "media",
                OWNER,
                label="Media",
                functional_checks=(Check("catalog", self.probe),),
            )
        )

    def register_jobs(self, jobs: JobRegistry) -> list[Any]:
        jobs.register(
            IMAGE_JOB, self.images.run, idempotency="image ref checked before fetching", owner=OWNER
        )

        async def catch_up(
            payload: dict[str, Any],
        ) -> None:  # issue 569/576: after a restore without the images
            await self.images.catch_up()

        jobs.register(
            CATCH_UP_JOB,
            catch_up,
            idempotency="committed batches; a cover waiting or queued today is not queued again",
            timeout_seconds=1800,
            owner=OWNER,
        )

        async def review(payload: dict[str, Any]) -> None:
            await self.history_rewards.review_endings(payload)

        jobs.register(  # #342: queued once by a migration
            REVIEW_JOB,
            review,
            idempotency="each finish published once (its dedup key)",
            timeout_seconds=600,
            owner=OWNER,
        )

        async def poll() -> None:
            await self.poller.tick()

        async def ingest() -> None:
            await self.ingestor.run()
            await self.history_rewards.run()
            await self.aggregator.run()

        async def aggregate() -> None:
            while await self.aggregator.run():
                pass

        async def enrich() -> None:
            await self.enricher.run()

        async def images() -> None:  # 027: covers whose fetch failed are tried again
            await self.images.backfill()

        async def untangle() -> None:  # #612: a series once taken by the film sharing its number
            while await self.untangler.run():
                pass

        async def lookups_ahead() -> None:  # issue 625, « complete »: due answers, then the library's own
            await self.lookups.refresh_due()
            await self._lookups_ahead()

        async def lookups_sweep() -> None:  # issue 625: answers nobody opened for long go
            await self.lookups.sweep()

        async def metadata_pictures() -> None:
            if self.enricher.pictures is not None:
                await self.enricher.pictures.sweep()

        # #256: books and audiobooks left without a word end, their minutes counted (#259: the radio too)
        async def sittings() -> None:
            while await self.books.sweep():
                pass
            while await self.radio.sweep():  # #259: the radio's too
                pass

        async def measures() -> None:  # issue 684: those whose end came, the services to ask again
            await self.measures.sweep()

        async def request_faces() -> None:  # #379: books, games… asked without their cover and sheet
            await self.requests.give_faces()

        async def cnc_visas() -> None:  # issue 478: the CNC's open list, for a portal rating as France
            if await self.gate.country() == "FR":
                await self.cnc.refresh()

        async def feed_notices() -> None:  # #299: what arrived in « Mon fil », told once
            providers = self.capabilities.system_providers(NOTIFY)
            if providers:
                await self.feed.notify_due(providers[0].provider)

        async def watch_parties() -> None:  # spec 033: reminders, and the parties whose screening came
            await self.watch_parties.tick()

        async def told_sittings() -> None:  # issue 626: the portal's sittings, told to their library
            await self.books.tell()

        async def member_sessions() -> None:  # issue 586: what members read in the library as themselves
            if await self.access.sync_sessions(self.ingestor.store):
                await self.ingestor.echoes()

        async def origins_live() -> None:  # issue 682: the sessions of services without a history
            await self.origins.live()

        async def origins_past() -> None:  # issue 682: once, the plays ingested before
            await self.origins.past()

        async def origins_sweep() -> None:
            await self.origins.sweep()

        return [
            self.start,
            register_periodic(
                jobs, self.database, "media.measures", timedelta(minutes=5), measures, owner=OWNER
            ),
            register_periodic(jobs, self.database, POLL_JOB, timedelta(seconds=15), poll, owner=OWNER),
            register_periodic(
                jobs, self.database, "media.watchparty_tick", timedelta(minutes=1), watch_parties, owner=OWNER
            ),
            register_periodic(
                jobs, self.database, "media.feed_notices", timedelta(minutes=30), feed_notices, owner=OWNER
            ),
            register_periodic(
                jobs,
                self.database,
                ACTIVITY_JOB,
                timedelta(minutes=10),
                ingest,
                owner=OWNER,
                timeout_seconds=1800,
            ),
            register_periodic(
                jobs, self.database, AGGREGATE_JOB, timedelta(minutes=2), aggregate, owner=OWNER
            ),
            register_periodic(
                jobs, self.database, "media.images_backfill", timedelta(hours=1), images, owner=OWNER
            ),
            register_periodic(
                jobs,
                self.database,
                "media.untangle_kinds",
                timedelta(hours=1),
                untangle,
                owner=OWNER,
                timeout_seconds=1800,
            ),
            register_periodic(
                jobs,
                self.database,
                "media.lookups_refresh",
                timedelta(minutes=15),
                lookups_ahead,
                owner=OWNER,
                timeout_seconds=900,
            ),
            register_periodic(
                jobs, self.database, "media.lookups_sweep", timedelta(days=1), lookups_sweep, owner=OWNER
            ),
            register_periodic(  # issue 571: the metadata pictures unused for long, and orphan files, go
                jobs,
                self.database,
                "media.metadata_images_sweep",
                timedelta(days=1),
                metadata_pictures,
                owner=OWNER,
                timeout_seconds=1800,
            ),
            register_periodic(
                jobs, self.database, "media.request_faces", timedelta(hours=6), request_faces, owner=OWNER
            ),
            register_periodic(
                jobs, self.database, "media.origins_live", timedelta(minutes=1), origins_live, owner=OWNER
            ),
            register_periodic(
                jobs,
                self.database,
                "media.origins_past",
                timedelta(minutes=10),
                origins_past,
                owner=OWNER,
                timeout_seconds=1800,
                queue=BULK_QUEUE,  # a whole history read again never holds up the live plays
            ),
            register_periodic(
                jobs, self.database, "media.origins_sweep", timedelta(days=1), origins_sweep, owner=OWNER
            ),
            register_periodic(
                jobs, self.database, "media.books_sweep", timedelta(minutes=5), sittings, owner=OWNER
            ),
            register_periodic(
                jobs,
                self.database,
                "media.sittings_told",
                timedelta(minutes=5),
                told_sittings,
                owner=OWNER,
                timeout_seconds=900,
            ),
            register_periodic(
                jobs,
                self.database,
                "media.member_sessions",
                timedelta(minutes=30),
                member_sessions,
                owner=OWNER,
                timeout_seconds=1800,
            ),
            register_periodic(
                jobs,
                self.database,
                "media.cnc_visas",
                timedelta(days=7),
                cnc_visas,
                owner=OWNER,
                timeout_seconds=600,
            ),
            register_periodic(
                jobs,
                self.database,
                ENRICH_JOB,
                timedelta(minutes=2),
                enrich,
                owner=OWNER,
                timeout_seconds=900,
            ),
        ]

    async def run_now(self, what: str) -> None:
        """Queue an immediate run of the history ingestion or of the metadata enrichment (027)."""
        kind = ACTIVITY_JOB if what == "history" else ENRICH_JOB
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            await enqueue(
                uow.session,
                kind=kind,
                dedup_key=f"{kind}:manual:{now.strftime('%Y%m%dT%H%M')}",
                run_at=now,
                clock=self.clock,
            )

    async def start(self) -> None:
        await self.refresh_config()

    # --- status ----------------------------------------------------------------------------------------
    async def status(self) -> dict[str, Any]:
        async with self.database.session() as session:
            unresolved = await session.scalar(select(func.count()).where(SourceItem.object_id.is_(None)))
            candidates = await session.scalar(select(func.count()).where(MatchCandidate.state == "proposed"))
            unlinked = await session.scalar(
                select(func.count()).where(
                    PlaybackSession.user_id.is_(None), PlaybackSession.ended.is_(False)
                )
            )
            per_service = {
                str(service): last
                for service, last in await session.execute(
                    select(SourceItem.service_id, func.max(SourceItem.last_seen_at)).group_by(
                        SourceItem.service_id
                    )
                )
            }
        metrics.gauge("media.match_candidates", float(candidates or 0))
        return {
            "unresolved_items": int(unresolved or 0),
            "match_candidates": int(candidates or 0),
            "unlinked_sessions": int(unlinked or 0),
            "freshness": {k: v.isoformat() if v else None for k, v in per_service.items()},
            "metrics": metrics.snapshot(),
        }

    async def probe(self) -> CheckResult:
        status = await self.status()
        facts = {k: status[k] for k in ("unresolved_items", "match_candidates", "unlinked_sessions")}
        failures = int(status["metrics"].get("media.playback.poll_failures", 0))
        if failures:
            return CheckResult("degraded", "some playback polls failed", {**facts, "poll_failures": failures})
        return CheckResult("ok", "the media catalog is fresh", facts)

    async def object_exists(self, object_id: UUID) -> bool:
        async with self.database.session() as session:
            from portalab.modules.media.models import MediaObject

            return await session.get(MediaObject, object_id) is not None
