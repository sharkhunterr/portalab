"""``plex`` connector: Plex Media Server.

* ``media.library`` (sync): every movie, show, season, episode, album and track of the server's
  libraries (``/library/sections/<id>/all?type=…`` paged with ``X-Plex-Container-*``), with external ids
  from ``Guid`` (``tmdb://``, ``imdb://``, ``tvdb://``).
* ``media.playback``: live sessions (``/status/sessions``) and the watch history
  (``/status/sessions/history/all``).
* ``media.activity_history`` (027): the whole watch history, paged oldest first, for the statistics. When
  Tautulli watches the same server its richer rows win (same ``plex`` family, higher priority).
* ``service.health_probe``: an authenticated ``/`` round trip.
* ``media.streaming`` (027, #2): the portal's own player, fed by the universal transcoder (``streaming``).
* ``media.livetv`` (issue 553): the DVR's live TV channels, their guide and streams (``livetv``).
* ``media.video_frames`` (issue 230): still images of a film's own file, for the cards (``frames``).
* ``media.extra_files`` (issue 667): a title's own trailers as files, relayed as they are (``trailers``).

Authentication uses the server's ``X-Plex-Token`` (Plex Web → any item → *Get Info* → *View XML*: the
``X-Plex-Token`` parameter of the address, or ``Preferences.xml`` → ``PlexOnlineToken``).
"""

from collections.abc import AsyncIterator, Mapping, Sequence
from datetime import datetime
from typing import Any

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
    EXTRA_FILES,
    EXTRAS,
    ITEM_LINKS,
    LIBRARY,
    LIVE_TV,
    PLAYBACK,
    PLAYBACK_CONTROL,
    STREAMING,
    TECHNICAL,
    THEMES,
    VIDEO_FRAMES,
    ActivityPage,
    ExtraVideo,
    ExtraVideoKind,
    MediaExtras,
    ServiceAccount,
    SourceActivity,
    SourceHistoryItem,
    SourcePlayback,
    resolution_of,
)
from portalab.capabilities.media.access import SERVICE_ACCESS
from portalab.capabilities.media.playing import PLAYBACK_DETAILS, rows
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.connectors.http_base import (
    HttpConnector,
    _Probe,
    binding,
    disk_size,
    image_key,
    parse_time,
    safe_id,
)

PAGE = 200
# Plex metadata type numbers per section type, and the Media kind each becomes.
SECTION_TYPES: dict[str, tuple[tuple[int, str], ...]] = {
    "movie": ((1, "movie"),),
    "show": ((2, "series"), (3, "season"), (4, "episode")),
    "artist": ((9, "album"), (10, "track")),
}
KINDS = {
    "movie": "movie",
    "show": "series",
    "season": "season",
    "episode": "episode",
    "album": "album",
    "track": "track",
}


def _container(document: Any) -> Mapping[str, Any]:
    if not isinstance(document, Mapping) or not isinstance(document.get("MediaContainer"), Mapping):
        raise InvalidPayload("not a Plex MediaContainer")
    container: Mapping[str, Any] = document["MediaContainer"]
    return container


def _image_ref(key: str, thumb: Any) -> str | None:
    """#272: the poster's reference carries its version (``/library/metadata/<key>/thumb/<version>``), so a
    poster changed on Plex is fetched again; the item's key alone never changed."""
    if not thumb:
        return None
    version = str(thumb).rstrip("/").rsplit("/", 1)[-1]
    return f"{key}:{version}" if version.isdigit() else key


def _ids(item: Mapping[str, Any]) -> dict[str, str]:
    ids: dict[str, str] = {}
    for guid in item.get("Guid") or []:
        scheme, _, value = str(guid.get("id", "")).partition("://")
        if scheme in ("tmdb", "imdb", "tvdb") and value:
            ids[scheme] = value
    return ids


def _parent(item: Mapping[str, Any], kind: str) -> str | None:
    if kind in ("season", "episode", "track") and item.get("parentRatingKey"):
        return str(item["parentRatingKey"])
    return None


def _size(item: Mapping[str, Any]) -> int | None:
    parts = [part for media in rows(item.get("Media")) for part in rows(media.get("Part"))]
    return disk_size(sum(p["size"] for p in parts if isinstance(p.get("size"), int)))


def _seconds(ms: Any) -> float | None:
    return round(ms / 1000, 1) if isinstance(ms, int | float) and ms > 0 else None


class PlexConnector(HttpConnector):
    key = "plex"
    name = "Plex"
    description = "Your Plex Media Server: films, series, music and what is playing."
    icon = "film"
    category = "media"
    secret_fields: frozenset[str] = frozenset({"token"})
    provides: Sequence[CapabilityBinding] = (
        binding(LIBRARY, syncable=True),
        binding(PLAYBACK),
        binding(HEALTH_PROBE),
        binding(ACCOUNTS),
        binding(SERVICE_ACCESS),  # issue 684
        binding(ACTIVITY_HISTORY, driven=True),
        binding(ITEM_LINKS),
        binding(TECHNICAL),  # #354
        binding(PLAYBACK_CONTROL),  # #671
        binding(PLAYBACK_DETAILS),  # #679
        binding(STREAMING),
        binding(VIDEO_FRAMES),
        binding(EXTRA_FILES),
        binding(THEMES),
        binding(EXTRAS),  # issue 465: its extras (trailers, featurettes…)
        binding(LIVE_TV),  # issue 553: its DVR's live TV channels
    )
    status_path = "/"
    complete_listing = True  # #635: every sync pages through every library section
    public_path = "/identity"

    def auth_headers(self, service: ServiceHandle) -> dict[str, str]:
        return {
            "X-Plex-Token": service.secrets.get("token", ""),
            "X-Plex-Client-Identifier": "portalab",
            "X-Plex-Product": "Portalab",
        }

    def describe(self, status: Any) -> str:
        container = _container(status)
        if "version" not in container:
            raise InvalidPayload("not a Plex server root")
        return f"{container.get('friendlyName') or self.name} (Plex {container['version']})"

    def looks_like_us(self, public: Any) -> bool:
        try:
            return "machineIdentifier" in _container(public)
        except InvalidPayload:
            return False

    async def sync(
        self, ctx: SyncContext, cursor: Mapping[str, Any] | None
    ) -> AsyncIterator[SourceRecord | SyncProgress]:
        service = ctx.service
        sections = _container(await self.get_json(service, "/library/sections")).get("Directory") or []
        count = 0
        total = 0
        unmapped: list[str] = []
        for section in sections:  # sizes first, for the progress bar (one tiny request per type)
            section_id = safe_id(section.get("key"))
            for type_number, _kind in SECTION_TYPES.get(str(section.get("type")), ()):
                head = _container(
                    await self.request(
                        service,
                        "GET",
                        f"/library/sections/{section_id}/all",
                        params={"type": type_number},
                        headers={"X-Plex-Container-Start": "0", "X-Plex-Container-Size": "0"},
                    )
                )
                total += int(head.get("totalSize") or head.get("size") or 0)
        yield SyncProgress(cursor={}, total=total)
        for section in sections:
            section_id = safe_id(section.get("key"))
            for type_number, kind in SECTION_TYPES.get(str(section.get("type")), ()):
                start = 0
                while True:
                    page = _container(
                        await self.request(
                            service,
                            "GET",
                            f"/library/sections/{section_id}/all",
                            params={"type": type_number, "includeGuids": 1},
                            headers={
                                "X-Plex-Container-Start": str(start),
                                "X-Plex-Container-Size": str(PAGE),
                            },
                        )
                    )
                    items = page.get("Metadata") or []
                    for item in items:
                        if not item.get("title"):
                            if item.get("ratingKey") is not None:
                                unmapped.append(safe_id(item["ratingKey"]))  # still in Plex: kept
                            continue
                        key = safe_id(item.get("ratingKey"))
                        payload = {
                            "title": str(item["title"])[:500],
                            "original_title": item.get("originalTitle"),
                            "ids": _ids(item),
                            "parent": _parent(item, kind),
                            "position": item.get("index"),
                            "year": item.get("year"),
                            "overview": (item.get("summary") or "")[:5000] or None,
                            "genres": [g.get("tag") for g in item.get("Genre") or [] if g.get("tag")][:30],
                            "people": [r.get("tag") for r in item.get("Role") or [] if r.get("tag")][:50],
                            # #92: found by its director too
                            "directors": [d.get("tag") for d in item.get("Director") or [] if d.get("tag")][
                                :10
                            ],
                            "duration_s": _seconds(item.get("duration")),
                            "image": _image_ref(key, item.get("thumb")),
                            # 027: release (or air) date, for « Recent releases »
                            "released": _day(item.get("originallyAvailableAt")),
                            "resolution": resolution_of(_media(item).get("videoResolution")),
                            # issue 682: its files on the disk, every version
                            "size": _size(item),
                            # 032: its age rating as the server knows it (« fr/12 », « PG-13 »…)
                            "content_rating": (str(item.get("contentRating") or "")[:40] or None),
                        }
                        yield self.record(service, key, kind, payload, parse_time(item.get("addedAt")))
                        count += 1
                    start += len(items)
                    total = int(page.get("totalSize") or page.get("size") or 0)
                    if not items or start >= total:
                        break
        yield SyncProgress(cursor={"items": count}, present=tuple(unmapped))

    def provider(self, capability: str, service: ServiceHandle) -> Any:
        if capability == LIBRARY:
            return _Library(self, service)
        if capability == PLAYBACK:
            return _Playback(self, service)
        if capability == PLAYBACK_CONTROL:
            return _Control(self, service)
        if capability == PLAYBACK_DETAILS:
            from portalab.connectors.plex.details import PlexDetails

            return PlexDetails(self, service)
        if capability == HEALTH_PROBE:
            return _Probe(self, service)
        if capability == SERVICE_ACCESS:
            from portalab.connectors.plex.access import PlexAccess

            return PlexAccess(self, service)
        if capability == ACCOUNTS:
            return _Accounts(self, service)
        if capability == ACTIVITY_HISTORY:
            return _History(self, service)
        if capability == ITEM_LINKS:
            return _Links(self, service)
        if capability == STREAMING:
            from portalab.connectors.plex.streaming import PlexStreaming

            return PlexStreaming(self, service)
        if capability == LIVE_TV:
            from portalab.connectors.plex.livetv import PlexLiveTv

            return PlexLiveTv(self, service)
        if capability == VIDEO_FRAMES:
            from portalab.connectors.plex.frames import PlexFrames

            return PlexFrames(self, service)
        if capability == EXTRA_FILES:
            from portalab.connectors.plex.trailers import PlexTrailers

            return PlexTrailers(self, service)
        if capability == THEMES:
            return _Themes(self, service)
        if capability == EXTRAS:
            return _Extras(self, service)
        if capability == TECHNICAL:
            from portalab.connectors.plex.technical import PlexTechnical

            return PlexTechnical(self, service)
        return None


class _Library:
    def __init__(self, connector: PlexConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def fetch_image(self, ref: str) -> bytes:
        # issue 461: through Plex's photo transcoder — for a poster kept on its original host
        # (metadata.plex.tv, TMDB), ``/thumb`` answers a redirect to that host, which is refused; the
        # transcoder fetches and keeps the picture itself and answers it
        return await self.connector.get_bytes(
            self.service,
            "/photo/:/transcode",
            url=f"/library/metadata/{image_key(ref)}/thumb",
            width=1000,
            height=1500,
            minSize=1,
            upscale=0,
        )


# issue 465: Plex's extras (``subtype``, else ``extraType``) → the portal's kinds
EXTRA_SUBTYPES: dict[str, ExtraVideoKind] = {
    "trailer": "trailer",
    "behindTheScenes": "behind_the_scenes",
    "deleted": "deleted",
    "featurette": "featurette",
    "interview": "interview",
    "sceneOrSample": "clip",
    "short": "clip",
}
EXTRA_TYPES: dict[int, ExtraVideoKind] = {
    1: "trailer",
    2: "deleted",
    3: "interview",
    5: "behind_the_scenes",
    6: "clip",
    10: "featurette",
    11: "clip",
}
EXTRAS_KEPT = 40


def map_extras(document: Any) -> list[ExtraVideo]:
    """Issue 465: a title's extras as Plex lists them (``/library/metadata/{key}/extras``)."""
    container = document.get("MediaContainer") if isinstance(document, Mapping) else None
    out: list[ExtraVideo] = []
    for item in (container or {}).get("Metadata") or [] if isinstance(container, Mapping) else []:
        if not isinstance(item, Mapping) or not item.get("ratingKey"):
            continue
        key = str(item["ratingKey"])
        if not key.isdigit():
            continue
        extra_type = str(item.get("extraType") or "")
        kind: ExtraVideoKind = EXTRA_SUBTYPES.get(str(item.get("subtype") or "")) or (
            EXTRA_TYPES.get(int(extra_type), "other") if extra_type.isdigit() else "other"
        )
        duration = item.get("duration")
        out.append(
            ExtraVideo(
                site="service",
                key=key,
                name=str(item.get("title") or "")[:200],
                kind=kind,
                duration_s=float(duration) / 1000 if isinstance(duration, int) and duration > 0 else None,
                picture=key if item.get("thumb") else None,
            )
        )
    return out[:EXTRAS_KEPT]


class _Extras:
    """Issue 465: the extras Plex keeps with a title it holds (trailers, featurettes, deleted scenes…) —
    played by the portal's own player, as the title is."""

    def __init__(self, connector: PlexConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def extras(
        self, kind: str, ids: Mapping[str, str], external_id: str | None, language: str
    ) -> MediaExtras:
        if kind not in ("movie", "series") or not external_id:
            return MediaExtras()
        document = await self.connector.get_json(
            self.service, f"/library/metadata/{safe_id(external_id)}/extras"
        )
        return MediaExtras(videos=map_extras(document))

    async def extra_image(self, ref: str, preview: bool = False) -> bytes:
        return await self.connector.get_bytes(
            self.service,
            "/photo/:/transcode",
            url=f"/library/metadata/{safe_id(ref)}/thumb",
            width=480 if preview else 1280,
            height=270 if preview else 720,
            minSize=1,
            upscale=0,
        )


class _Themes:
    """Issue 265: a show's theme music (the blind test) — ``None`` when Plex keeps none."""

    def __init__(self, connector: PlexConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def theme(self, external_id: str) -> bytes | None:
        try:
            data = await self.connector.get_bytes(
                self.service, f"/library/metadata/{safe_id(external_id)}/theme"
            )
        except ProviderNotFound:
            return None
        return data or None


class _Control:
    """Issue 671: a session ended by the server, with a word its viewer reads — a Plex Pass feature."""

    def __init__(self, connector: "PlexConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def stop(self, session_key: str, reason: str) -> bool:
        container = _container(await self.connector.get_json(self.service, "/status/sessions"))
        found = next(
            (i for i in container.get("Metadata") or [] if str(i.get("sessionKey")) == session_key), None
        )
        session = str(((found or {}).get("Session") or {}).get("id") or "")
        if not session:
            raise ProviderNotFound("this play is over")
        try:
            await self.connector.request(
                self.service,
                "GET",
                "/status/sessions/terminate",
                params={"sessionId": session, "reason": reason},
            )
        except ProviderAuthError:  # the token reads the sessions: ending one is what is refused
            return False
        except InvalidPayload:  # an empty page rather than JSON: done
            return True
        return True


class _Playback:
    def __init__(self, connector: PlexConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def now_playing(self) -> Sequence[SourcePlayback]:
        container = _container(await self.connector.get_json(self.service, "/status/sessions"))
        sessions = []
        for item in container.get("Metadata") or []:
            player = item.get("Player") or {}
            user = item.get("User") or {}
            state = player.get("state")
            live = item.get("live") in (1, "1", True)
            parent = item.get("grandparentTitle") or None
            sessions.append(
                SourcePlayback(
                    session_key=str(item.get("sessionKey")),
                    state=state if state in ("playing", "paused", "buffering") else "playing",
                    # #47: a live TV programme is a « live » session, whatever its guide entry's type
                    kind="live" if live else KINDS.get(str(item.get("type")), "movie"),
                    title=str(parent or item.get("title") or "?"),
                    external_user_id=str(user["id"]) if user.get("id") else None,
                    # a guide entry is not in any library
                    item_external_id=None if live else item.get("ratingKey"),
                    ids=_ids(item),
                    position_s=_seconds(item.get("viewOffset")) or 0.0,
                    duration_s=_seconds(item.get("duration")),
                    device=player.get("title") or player.get("device"),
                    subtitle=str(item["title"]) if parent and item.get("title") else None,
                    channel=_channel(item) if live else None,
                )
            )
        return sessions

    async def recent_history(self, since: datetime) -> Sequence[SourceHistoryItem]:
        container = _container(
            await self.connector.get_json(
                self.service,
                "/status/sessions/history/all",
                sort="viewedAt:desc",
                **{"viewedAt>": int(since.timestamp())},
            )
        )
        history = []
        for item in container.get("Metadata") or []:
            viewed = parse_time(item.get("viewedAt"))
            if viewed is None or viewed < since:
                continue
            duration = _seconds(item.get("duration"))
            history.append(
                SourceHistoryItem(
                    external_user_id=str(item.get("accountID")),
                    kind=KINDS.get(str(item.get("type")), "movie"),
                    title=str(item.get("grandparentTitle") or item.get("title") or "?"),
                    occurred_at=viewed,
                    position_s=duration or 0.0,
                    duration_s=duration,
                    item_external_id=item.get("ratingKey"),
                )
            )
        return sorted(history, key=lambda h: h.occurred_at)


def _channel(item: Mapping[str, Any]) -> str | None:
    """#47: the channel a live TV session shows (its name, else its call sign)."""
    for media in item.get("Media") or []:
        name = media.get("channelTitle") or media.get("channelCallSign")
        if name:
            return str(name)
    return str(item.get("sourceTitle") or "") or None


def _day(value: Any) -> str | None:
    text = str(value or "")[:10]
    return text if len(text) == 10 and text[4] == "-" and text[7] == "-" else None


def map_history(item: Mapping[str, Any]) -> SourceActivity | None:
    viewed = parse_time(item.get("viewedAt"))
    account = item.get("accountID")
    kind = "live" if item.get("live") in (1, "1", True) else KINDS.get(str(item.get("type")))
    if viewed is None or account in (None, "") or kind not in ("movie", "episode", "track", "live"):
        return None
    key = str(item.get("historyKey") or "").rstrip("/").rsplit("/", 1)[-1]
    ref = key or f"{item.get('ratingKey')}-{int(viewed.timestamp())}-{account}"
    duration = _seconds(item.get("duration"))
    parent = item.get("grandparentTitle") if kind in ("episode", "track") else None
    return SourceActivity(
        ref=ref[:200],
        external_user_id=str(account),
        kind=kind,
        title=str(item.get("title") or "?")[:500],
        started_at=viewed,
        stopped_at=viewed,
        watched_s=duration or 0.0,
        duration_s=duration,
        progress=1.0,
        item_external_id=str(item["ratingKey"]) if item.get("ratingKey") else None,
        parent_title=str(parent)[:500] if parent else None,
        ids=_ids(item),
        year=item.get("year") if isinstance(item.get("year"), int) else None,
        family="plex",
        priority=10,
    )


def _media(item: Mapping[str, Any]) -> Mapping[str, Any]:
    """027: an item's first media version (its file's resolution, codecs…)."""
    versions = item.get("Media")
    first = versions[0] if isinstance(versions, list) and versions else None
    return first if isinstance(first, Mapping) else {}


class _History:
    def __init__(self, connector: PlexConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def history(self, *, since: datetime | None, cursor: str | None) -> ActivityPage:
        start = int(cursor) if cursor and cursor.isdigit() else 0
        params: dict[str, Any] = {"sort": "viewedAt:asc"}
        if since is not None:
            params["viewedAt>"] = int(since.timestamp()) - 1
        container = _container(
            await self.connector.request(
                self.service,
                "GET",
                "/status/sessions/history/all",
                params=params,
                headers={"X-Plex-Container-Start": str(start), "X-Plex-Container-Size": str(PAGE)},
            )
        )
        rows = container.get("Metadata") or []
        items = [a for a in (map_history(r) for r in rows) if a is not None]
        total = int(container.get("totalSize") or 0)
        done = len(rows) < PAGE or (total and start + len(rows) >= total)
        return ActivityPage(
            items=items,
            cursor=None if done else str(start + len(rows)),
            total=total or None,
            position=start + len(rows),
        )


class _Accounts:
    """The accounts known to the server (owner, home and shared users): ids match sessions and history."""

    def __init__(self, connector: PlexConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def list_accounts(self) -> Sequence[ServiceAccount]:
        from portalab.connectors.plex.streaming import OWNER as OWNER_ACCOUNT
        from portalab.connectors.plex.streaming import with_access

        container = _container(await self.connector.get_json(self.service, "/accounts"))
        try:  # issue 582: who can still use the server (plex.tv); unknown when plex.tv does not answer
            access: dict[str, str | None] | None = await with_access(self.connector, self.service)
        except Exception:
            access = None
        out = []
        for a in container.get("Account") or []:
            if not (a.get("id") and a.get("name")):  # id 0 is the anonymous system account
                continue
            key = str(a["id"])
            owner = key == OWNER_ACCOUNT
            out.append(
                ServiceAccount(
                    external_id=key,
                    username=a.get("name"),
                    display_name=a.get("name"),
                    email=(access or {}).get(key),
                    active=None if access is None else owner or key in access,
                )
            )
        return out


class _Links:
    """027: a title's page in Plex — the universal web app (``app.plex.tv``) addressed by the server's
    machine identifier, which opens for every member signed in to Plex, at home or away, whatever address
    the server answers on; nothing to configure."""

    def __init__(self, connector: Any, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def item_path(self, external_id: str, kind: str) -> str | None:
        machine = _MACHINES.get(self.service.service_id)
        if machine is None:
            machine = str(
                _container(await self.connector.get_json(self.service, "/identity")).get("machineIdentifier")
                or ""
            )
            if not machine:
                return None
            _MACHINES[self.service.service_id] = machine
        key = safe_id(external_id)
        return f"{PLEX_APP}/server/{machine}/details?key=%2Flibrary%2Fmetadata%2F{key}"


_MACHINES: dict[Any, str] = {}
PLEX_APP = "https://app.plex.tv/desktop/#!"
