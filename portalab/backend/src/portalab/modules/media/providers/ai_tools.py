"""AI read tools (T031; for 018): catalog search, my history and recommendations. Each tool runs **as the
acting principal** (the user the assistant acts for), returns only what that user may see (never another
user's private history) and plain values only — no source URLs, tokens or service internals.

Issue 171: they are now offered to the assistant (they were written, never registered), with
``media.status``: where a title stands — found in the catalog, then its journey asked by the media page
(requested, approved, released, searched by the download manager, downloading, imported, available), each
step with the facts that explain it, and the step it is stuck at."""

from collections.abc import Awaitable, Callable, Mapping
from contextlib import suppress
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any
from uuid import UUID

from portalab.capabilities.ai import AITool, AIToolRegistry, ResultState, SourceRef, ToolResult
from portalab.core.authz_port import Principal
from portalab.core.errors import NotFound, Unavailable
from portalab.core.time import Clock, utc_now
from portalab.modules.media.catalog import CatalogQuery
from portalab.modules.media.cleanup_reason import in_words
from portalab.modules.media.discovery.shelves import Discovery
from portalab.modules.media.matching import fold
from portalab.modules.media.permissions import MEDIA_READ
from portalab.modules.media.providers.ports import HistoryReader
from portalab.modules.media.sections.service import SEEN

# issue 647: a wish said in a sentence → up to five titles, each with why (the mood finder's)
Suggest = Callable[[Principal, str], Awaitable[list[tuple[Any, str]]]]


@dataclass(frozen=True, slots=True)
class ToolDefinition:
    name: str
    description: str
    permission: str
    parameters: Mapping[str, Any]
    run: Callable[[Principal, Mapping[str, Any]], Awaitable[Mapping[str, Any]]]


OWNER = "module:media"


def closeness(asked: str, title: str, same_kind: bool) -> float:
    """How close a title is to the one asked (folded, « _ » as spaces), a little more for the kind asked."""
    a, b = fold(asked), fold(title.replace("_", " "))
    score = SequenceMatcher(None, a, b).ratio()
    if a and a in b:
        score += 0.3  # every word asked is in the title
    return score + (0.15 if same_kind else 0.0)


STUCK = ("blocked", "failed")
UNDER_WAY = ("current", "waiting")
MAX_TEXT = 200


# #57: how a member keeps a title the cleanup will delete — told as is, so the answer points to the shop
RESCUE_HOW = (
    "Buy a « Rescue » in the shop (Marketplace, « Rescue » products), then press « Save this title » on the "
    "title's page: it leaves the deletion list for everyone. One rescue saves one title; unused rescues wait."
)


def _compact(value: Any, depth: int = 0) -> Any:
    """A journey's facts, small enough for the assistant's context: short texts, short lists."""
    if isinstance(value, str):
        return value[:MAX_TEXT]
    if isinstance(value, Mapping):
        return {str(k): _compact(v, depth + 1) for k, v in list(value.items())[:12]} if depth < 3 else None
    if isinstance(value, list | tuple):
        return [_compact(v, depth + 1) for v in value[:3]] if depth < 3 else None
    return value


class MediaAiTools:
    def __init__(
        self,
        catalog: CatalogQuery,
        history: HistoryReader,
        discovery: Discovery,
        journey: Any = None,
        clock: Clock | None = None,
        cleanup: Any = None,
        sections: Any = None,
        suggest: Suggest | None = None,
    ) -> None:
        self.suggest = suggest  # issue 647: « Une envie ? » as the assistant's own tool
        self.sections = sections  # issue 171: what the member saw of the title (the page's « viewing »)
        self.cleanup = cleanup  # issue 171: whether a title leaves the library (Maintainerr), and when
        self.catalog = catalog
        self.history = history
        self.discovery = discovery
        self.journey = journey
        self.clock = clock

    def definitions(self) -> list[ToolDefinition]:
        return [
            ToolDefinition(
                "media.search_catalog",
                "Find titles of the media catalog by words of their title (optionally a kind, a genre or a "
                "year). To advise what to watch, read, play or listen to, use media.suggest instead.",
                MEDIA_READ,
                {"q": "string", "kind": "string?", "genre": "string?", "year": "integer?"},
                self.search_catalog,
            ),
            ToolDefinition(
                "media.my_history",
                "What the current user recently watched, read, played or listened to, newest first "
                "(optionally only one kind: movie, episode, book, audiobook…).",
                MEDIA_READ,
                {"limit": "integer?"},
                self.my_history,
            ),
            ToolDefinition(
                "media.recommendations",
                "Media recommended for the current user.",
                MEDIA_READ,
                {},
                self.recommendations,
            ),
        ]

    async def _allowed(self, principal: Principal) -> bool:
        return await self.catalog._can(principal, MEDIA_READ)

    async def search_catalog(self, principal: Principal, params: Mapping[str, Any]) -> Mapping[str, Any]:
        if not await self._allowed(principal):
            return {"items": []}
        year = params.get("year")
        q = str(params.get("q") or "")[:200] or None
        genre = params.get("genre") or None
        year_of = int(year) if isinstance(year, int | str) and str(year).isdigit() else None
        rows, _ = await self.catalog.browse(
            principal, q=q, kind=params.get("kind") or None, genre=genre, year=year_of, limit=10
        )
        if not rows and params.get("kind"):  # issue 171: a « book » may be an audiobook — every kind then
            rows, _ = await self.catalog.browse(principal, q=q, genre=genre, year=year_of, limit=10)
        return {
            "items": [
                {
                    "id": str(r.id),
                    "kind": r.kind,
                    "title": r.title,
                    "year": r.year,
                    "available": r.available,
                }
                for r, _ in rows
            ]
        }

    async def my_history(self, principal: Principal, params: Mapping[str, Any]) -> Mapping[str, Any]:
        user = principal.acting_for or principal.user_id
        if user is None or not await self._allowed(principal):
            return {"items": []}
        limit = int(params.get("limit") or 20)
        kind = str(params.get("kind") or "").strip() or None  # issue 171: « my last film » is a movie
        items = await self.history.for_user(user, principal, limit=min(max(1, limit), 50), kind=kind)
        return {
            "items": [
                {
                    "id": str(i.object_id),
                    "title": i.title,
                    "kind": i.kind,
                    "at": i.occurred_at.isoformat(),
                    "finished": i.completed,
                }
                for i in items
            ]
        }

    async def recommendations(self, principal: Principal, params: Mapping[str, Any]) -> Mapping[str, Any]:
        if not await self._allowed(principal):
            return {"items": []}
        rows, _ = await self.discovery.shelf("recommended", principal)
        return {"items": [{"id": str(r.id), "kind": r.kind, "title": r.title} for r in rows[:10]]}

    # --- issue 171: offered to the assistant --------------------------------------------------------------
    async def status(self, principal: Principal, params: Mapping[str, Any]) -> ToolResult:
        title = str(params.get("title") or "").strip()[:200]
        wanted = str(params.get("id") or "").strip()
        if not title and not wanted:
            return ToolResult("error", {"error": "give the title or the id"})
        if not await self._allowed(principal):
            return ToolResult("ok", {"found": False, "title": title})
        found: list[Any] = []
        images: dict[Any, Any] = {}
        if wanted:  # the page the member is on names it (« media id=… »)
            try:
                view = await self.catalog.get(principal, UUID(wanted))
            except (ValueError, NotFound):
                if not title:
                    return ToolResult("ok", {"found": False, "id": wanted})
                view = None  # a made-up id: the title still searches
            if view is not None:
                found, images = [view], {view.id: getattr(view, "image_id", None)}
            if view is not None and title and closeness(title, view.title, False) < 0.5:
                # issue 171: the page names one title, the question another (« Avatar 5 » asked on an
                # audiobook's page) — the question wins
                found, wanted = [], ""
        if not found and title:
            # issue 171: every kind, the closest first — a « book » may be an audiobook, a title stored as
            # « Le prophete blanc_L_Assassin_royal_7 » is still « l'assassin royal »
            year = params.get("year")
            rows, _ = await self.catalog.browse(
                principal,
                q=title,
                year=int(year) if isinstance(year, int) else None,
                limit=12,
            )
            wanted_kind = str(params.get("kind") or "")
            rows = sorted(rows, key=lambda row: -closeness(title, row[0].title, row[0].kind == wanted_kind))
            found = [r for r, _ in rows[:5]]
            images = {r.id: image for r, image in rows}
        if not found:
            return ToolResult(
                "ok",
                {
                    "found": False,
                    "title": title,
                    "hint": "Not in the portal's catalog, whatever its kind: nobody asked for it and it is "
                    "not in the library. It can be requested from the media page.",
                },
            )
        best = found[0]
        data: dict[str, Any] = {
            "found": True,
            "title": best.title,
            "year": best.year,
            "kind": best.kind,
            "available": bool(best.available),
            "other_matches": [f"{r.title} ({r.year})" if r.year else r.title for r in found if r is not best][
                :4
            ],
        }
        if params.get("kind") and best.kind != params.get("kind"):
            data["kind_note"] = f"Asked as a {params['kind']}, found as a {best.kind}."
        state: ResultState = "ok"
        if self.journey is not None:
            try:
                journey = await self.journey.journey(principal, best.id)
            except Exception:
                journey, state = None, "partial"  # a service away: what the catalog knows still answers
            if journey is not None:
                steps = [_compact(step) for step in journey.get("steps") or []]
                data["requested"] = journey.get("request") is not None
                data["request"] = _compact(journey.get("request"))
                data["download_manager"] = _compact(journey.get("manager"))
                data["steps"] = steps
                if episodes := journey.get("episodes"):  # issue 666: a series missing some of its episodes
                    data["episodes"] = {
                        "in_library": episodes["here"],
                        "total": episodes["total"],
                        "partially_available": episodes["partial"],
                        "missing": episodes["missing_count"],
                        "coming": episodes["coming"][:10],
                    }
                data["stuck_at"] = next((s["key"] for s in steps if s.get("status") in STUCK), None)
                data["under_way"] = next((s["key"] for s in steps if s.get("status") in UNDER_WAY), None)
                if not steps:
                    data["note"] = "Nobody asked for it and no download manager follows it."
        about = await self._about(principal, best.id)
        if about:
            data["about"] = about
        viewing = await self._viewing(principal, best.id, best.kind)
        if viewing:
            data["my_viewing"] = viewing
        leaving = await self._leaving(principal, best.id)
        if leaving:
            data["leaving_library"] = leaving
        return ToolResult(state, data, [self._card(best, images.get(best.id))])

    async def _about(self, principal: Principal, object_id: Any) -> dict[str, Any] | None:
        """What the title's page tells of it, in short: who made it (authors, narrators, people), its series,
        publisher, genres, length and a few lines of its overview."""
        if self.sections is None:
            return None
        try:
            info = (await self.sections.load("info", object_id, principal)).data or {}
        except Exception:
            return None

        def names(value: Any) -> list[str]:
            out = []
            for item in value if isinstance(value, list) else []:
                name = item.get("name") if isinstance(item, Mapping) else item
                role = item.get("role") or item.get("job") if isinstance(item, Mapping) else None
                if name:
                    out.append(f"{name} ({role})" if role else str(name))
            return out[:6]

        about: dict[str, Any] = {
            "authors": names(info.get("authors")),
            "narrators": names(info.get("narrators")),
            "people": names(info.get("people")),
            "series": info.get("series"),
            "series_position": info.get("series_position"),
            "publisher": info.get("publisher"),
            "released": info.get("released"),
            "genres": info.get("genres"),
            "minutes": round(info["duration_s"] / 60)
            if isinstance(info.get("duration_s"), int | float)
            else None,
            "pages": info.get("pages"),
            "platform": info.get("platform"),
            "overview": str(info.get("overview") or "")[:300] or None,
        }
        return {k: v for k, v in about.items() if v not in (None, "", [])} or None

    async def _viewing(self, principal: Principal, object_id: Any, kind: str) -> dict[str, Any] | None:
        """The member's own plays of the title (a series: its episodes), as the title's page shows them."""
        if self.sections is None:
            return None
        try:
            section = await self.sections.load("viewing", object_id, principal)
        except Exception:
            return None
        data = section.data or {}
        mine = [m for m in data.get("mine") or [] if isinstance(m, Mapping)]
        if not mine:  # a sentence: a small model follows it better than a bare false
            return {"watched": False, "plays": 0, "summary": "The member has never played this title."}
        last = mine[0]
        out: dict[str, Any] = {
            "plays": int(data.get("mine_total") or len(mine)),
            "last_at": str(last.get("at"))[:10],
        }
        if kind in ("series", "season"):
            finished = {m.get("title") for m in mine if (m.get("progress") or 0) >= SEEN}
            out["episodes_finished"] = len(finished)
            out["last_episode"] = last.get("title")
            out["note"] = (
                "Counts only the episodes played lately (at most 30 plays): not a full season tally."
            )
        else:
            out["status"] = data.get("status") or "started"
            if data.get("percent") is not None:
                out["percent"] = round(float(data["percent"]) * 100)
            out["summary"] = {
                "seen": "The member has seen it.",
                "in_progress": f"The member started it ({out.get('percent', 0)} %), not finished.",
            }.get(str(out["status"]), "The member started it.")
        return out

    async def _leaving(self, principal: Principal, object_id: Any) -> dict[str, Any] | None:
        """« Leaving soon »: the cleanup rule that put it on the deletion list, the day it goes, and
        whether someone saved it (a member can spend a rescue on the title's page)."""
        user = principal.acting_for or principal.user_id
        if self.cleanup is None or user is None or not self.cleanup.configured():
            return None
        try:
            status = await self.cleanup.status(object_id, user)
        except Exception:
            return None
        if not status.get("leaving"):
            return None
        saved = bool(status.get("saved"))
        leaving: dict[str, Any] = {
            "on_deletion_list": True,
            "cleanup_rules": sorted({str(e.get("collection") or "") for e in status["leaving"]} - {""})[:4],
            "leaves_on": status.get("delete_at") or "no date planned",
            "already_saved_by_a_member": saved,
        }
        if not saved:
            leaving["how_to_save_it"] = RESCUE_HOW
            leaving["my_rescues_left"] = int(status.get("credits") or 0)
            with suppress(Exception):  # issue 677: the rule's conditions, and what else keeps the title
                leaving["why"] = in_words(await self.cleanup.why(object_id))
        return leaving

    async def _posters(self, ids: list[str]) -> dict[str, str]:
        """The posters of some titles, as the portal's own image addresses (the cards beside an answer)."""
        try:
            async with self.catalog.database.session() as session:
                found = await CatalogQuery._images(session, [UUID(i) for i in ids])
        except Exception:
            return {}
        return {str(k): f"/api/v1/media/images/{v}" for k, v in found.items()}

    def _card(self, item: Any, image: Any) -> SourceRef:
        """Issue 171: a title as the answer's card — its poster and « year · kind » beside the answer."""
        return SourceRef(
            "media",
            f"media:{item.id}",
            item.title,
            "real",
            utc_now(self.clock),
            f"/media/{item.id}",
            image=f"/api/v1/media/images/{image}" if image else None,
            detail=" · ".join(str(v) for v in (item.year, item.kind) if v),
        )

    async def suggest_titles(self, principal: Principal, params: Mapping[str, Any]) -> ToolResult:
        """Issue 647: the library's titles for a wish (« a Christmas comedy with the kids », « the worst
        films »), each with why — the cards show their posters."""
        wish = " ".join(str(params.get("wish") or "").split())[:300]
        if len(wish) < 3:
            return ToolResult("error", {"error": "give the member's wish, in their words"})
        if self.suggest is None or not await self._allowed(principal):
            return ToolResult("ok", {"items": []})
        try:
            picks = await self.suggest(principal, wish)
        except Unavailable:
            return ToolResult("unavailable", {"items": []}, detail="the suggestions are unavailable")
        images = await self._posters([str(work.id) for work, _ in picks])
        items = [
            {"id": str(w.id), "kind": w.kind, "title": w.title, "year": w.year, "why": why}
            for w, why in picks
        ]
        cards = [
            SourceRef(
                "media",
                f"media:{w.id}",
                w.title,
                "real",
                utc_now(self.clock),
                f"/media/{w.id}",
                detail=" · ".join(str(v) for v in (w.year, w.kind) if v),
                image=images.get(str(w.id)),
            )
            for w, _ in picks
        ]
        return ToolResult("ok", {"items": items}, cards)

    def assistant_tools(self) -> list[AITool]:
        """The tools above as the assistant's: the read ones answer in a ``ToolResult`` with their page."""

        def wrap(definition: ToolDefinition, schema: Mapping[str, Any]) -> AITool:
            async def handler(principal: Principal, params: Mapping[str, Any]) -> ToolResult:
                data = dict(await definition.run(principal, params))
                shown = [i for i in data.get("items", [])[:6] if isinstance(i, Mapping) and i.get("id")]
                posters = await self._posters([str(i["id"]) for i in shown if not i.get("image")])
                cards = [
                    SourceRef(
                        "media",
                        f"media:{i['id']}",
                        str(i.get("title") or ""),
                        "real",
                        utc_now(self.clock),
                        f"/media/{i['id']}",
                        detail=" · ".join(str(v) for v in (i.get("year"), i.get("kind")) if v),
                        image=i.get("image") or posters.get(str(i["id"])),
                    )
                    for i in shown
                ]
                # the posters are for the cards, not the model: its context stays small
                data["items"] = [
                    {k: v for k, v in i.items() if k != "image"} if isinstance(i, Mapping) else i
                    for i in data.get("items", [])
                ]
                return ToolResult("ok", data, cards)

            return AITool(
                definition.name,
                definition.description,
                schema,
                definition.permission,
                "read",
                handler,
                owner=OWNER,
            )

        search, history, recommended = self.definitions()
        suggest = (
            [
                AITool(
                    "media.suggest",
                    "Advise titles of the library for a wish said in words: a mood, a theme (Christmas, "
                    "pirates…), an audience (with the kids), a genre, an era, a length, « like "
                    "Interstellar », « the worst films »… Give the member's wish in their own words, whole. "
                    "Use it whenever they ask what to watch, read, play or listen to; it returns up to five "
                    "titles, each with why it fits — present those, never other titles.",
                    {
                        "type": "object",
                        "properties": {"wish": {"type": "string", "minLength": 3, "maxLength": 300}},
                        "required": ["wish"],
                        "additionalProperties": False,
                    },
                    MEDIA_READ,
                    "read",
                    self.suggest_titles,
                    owner=OWNER,
                )
            ]
            if self.suggest is not None
            else []
        )
        return [
            *suggest,
            wrap(
                search,
                {
                    "type": "object",
                    "properties": {
                        "q": {"type": "string", "minLength": 1, "maxLength": 200},
                        "kind": {
                            "type": "string",
                            "enum": ["movie", "series", "book", "audiobook", "game", "music"],
                        },
                        "genre": {"type": "string", "maxLength": 60},
                        "year": {"type": "integer", "minimum": 1870, "maximum": 2100},
                    },
                    "required": ["q"],
                    "additionalProperties": False,
                },
            ),
            wrap(
                history,
                {
                    "type": "object",
                    "properties": {
                        "limit": {"type": "integer", "minimum": 1, "maximum": 50},
                        "kind": {
                            "type": "string",
                            "enum": ["movie", "episode", "series", "book", "audiobook", "game", "music"],
                        },
                    },
                    "additionalProperties": False,
                },
            ),
            wrap(recommended, {"type": "object", "properties": {}, "additionalProperties": False}),
            AITool(
                "media.status",
                "Where any title stands for the portal — film, series, book, audiobook, game… (it searches "
                "every kind and takes the closest title): in the library or not, and if "
                "it was requested, each step of its journey (requested, approved, released, searched by the "
                "download manager, downloading, imported, available) with what explains it, and whether "
                "it is on the library's deletion list (« leaving soon »: the rule, its conditions, the day, "
                "how to save it — watching it when the rule allows, or a rescue from the shop) — use it "
                "to say why a title is not available yet or why it will leave. Give its title, or its id "
                "when the user is on its page.",
                {
                    "type": "object",
                    "properties": {
                        "title": {"type": "string", "minLength": 1, "maxLength": 200},
                        "id": {"type": "string", "format": "uuid", "description": "the media id of the page"},
                        "kind": {"type": "string", "enum": ["movie", "series", "book", "audiobook", "game"]},
                        "year": {"type": "integer", "minimum": 1870, "maximum": 2100},
                    },
                    "additionalProperties": False,
                },
                MEDIA_READ,
                "read",
                self.status,
                owner=OWNER,
            ),
        ]

    def register(self, registry: AIToolRegistry) -> None:
        for tool in self.assistant_tools():
            if registry.get(tool.name) is None:
                registry.register(tool)
