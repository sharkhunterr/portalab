"""HTTP API of each member's taste (issue 190): the recommendations made for me, each with its reason; the
cards to judge one by one; what I said of a title (like, not for me, later), the lists it makes, and my taste
as I may see it — and forget. What I saw, read or played is the services' to tell."""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Query, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from portalab.core.authz_port import Principal
from portalab.core.errors import PortalError
from portalab.modules.media.api.router import Module, Reader, _me
from portalab.modules.media.observability import log
from portalab.modules.media.providers.taste_widgets import cards
from portalab.modules.media.taste.features import KINDS
from portalab.modules.media.taste.guide import Answer, Choice
from portalab.modules.media.taste.mood import MAX_WISH, MoodAnswer, MoodUnavailable, Progress
from portalab.modules.media.taste.service import Pick

router = APIRouter(prefix="/api/v1", tags=["media"])
Verdict = Literal["like", "dislike", "later"]


class TasteReason(BaseModel):
    """Why a title is offered: a trait it shares with my taste (``kind``: saga, franchise, director, cast,
    author, genre, keyword… and its ``name``) and the titles of mine that have it; ``rated`` when it is only
    well rated."""

    kind: str
    name: str | None = None
    titles: list[str] = []


class TasteCard(BaseModel):
    id: UUID
    kind: str
    title: str
    year: int | None = None
    available: bool = True
    image_id: UUID | None = None
    genres: list[str] = []
    overview: str | None = None
    rating: float | None = None
    author: str | None = None
    reason: TasteReason | None = None
    seen: bool = False  # a title the services say I saw, read or played, not judged yet: « did you like it? »
    verdict: Verdict | None = None
    locked: bool = False  # 032: above this household profile's age rating, shown locked


class TasteCards(BaseModel):
    items: list[TasteCard]


class TasteVerdictIn(BaseModel):
    verdict: Verdict


class TasteVerdictOut(BaseModel):
    object_id: UUID | None  # the work the verdict went to (an episode's: its series)
    verdict: Verdict | None


async def _cards(module: Module, picks: list[Pick], principal: Principal) -> list[TasteCard]:
    found = [TasteCard.model_validate(card) for card in await cards(module.database, picks)]
    # 032: not what a profile's age rating keeps from it (or shown locked, as its master chose)
    return await module.gate.mark(principal, await module.gate.keep(principal, found))


@router.get("/me/media/recommendations", response_model=TasteCards)
async def my_recommendations(
    principal: Reader,
    module: Module,
    kind: Annotated[str | None, Query(max_length=40)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> TasteCards:
    """What my taste recommends among the library's titles not seen yet — a film, a series, a book… or only
    one ``kind`` — each with its reason, never ten of one saga or director in a row."""
    kinds = [kind] if kind in KINDS else None
    picks = await module.taste.recommend(_me(principal), limit=limit, kinds=kinds)
    return TasteCards(items=await _cards(module, picks, principal))


@router.get("/media/{object_id}/alike", response_model=TasteCards)
async def alike(
    principal: Reader,
    module: Module,
    object_id: UUID,
    limit: Annotated[int, Query(ge=1, le=30)] = 16,
    skip: Annotated[list[UUID] | None, Query(max_length=60)] = None,
) -> TasteCards:
    """Issue 620: « You will like too » on a title's page — the library's titles nearest to this one (its
    people, saga, genres, themes), each with what ties it to it; not ``skip`` (its saga, shown above)."""
    picks = await module.taste.alike(object_id, limit=limit, skip=skip or ())
    return TasteCards(items=await _cards(module, picks, principal))


@router.get("/me/media/taste/deck", response_model=TasteCards)
async def my_deck(
    principal: Reader, module: Module, limit: Annotated[int, Query(ge=1, le=30)] = 12
) -> TasteCards:
    """Titles to judge one by one (« I like it », « not for me », « later »): mostly what my taste
    recommends, now and then one of mine not judged yet, and a well-rated one out of my habits."""
    return TasteCards(
        items=await _cards(module, await module.taste.deck(_me(principal), limit=limit), principal)
    )


@router.get("/me/media/taste/discover", response_model=TasteCards)
async def my_discoveries(
    principal: Reader, module: Module, limit: Annotated[int, Query(ge=1, le=30)] = 12
) -> TasteCards:
    """Off my beaten track, yet maybe for me: well-rated titles of genres I seldom go to, and titles of a
    medium I do not use yet that share a saga, an author or a theme with what I love — none of my
    recommendations."""
    return TasteCards(
        items=await _cards(module, await module.taste.discover(_me(principal), limit=limit), principal)
    )


@router.get("/me/media/taste")
async def my_taste(principal: Reader, module: Module) -> dict[str, Any]:
    """My taste as it is drawn: the genres, people, sagas and themes that weigh most, those that weigh
    against, how many works it comes from and my verdicts' counts."""
    return await module.taste.profile(_me(principal))


@router.delete("/me/media/taste", status_code=status.HTTP_204_NO_CONTENT)
async def forget_my_taste(principal: Reader, module: Module) -> None:
    """Forget everything I said of the titles (my history is untouched: its use is a preference)."""
    await module.taste.clear(_me(principal))


@router.get("/me/media/taste/lists/{verdict}", response_model=TasteCards)
async def my_list(
    principal: Reader, verdict: Verdict, module: Module, limit: Annotated[int, Query(ge=1, le=100)] = 50
) -> TasteCards:
    """The titles I said I like, are not for me, or keep for later — the last said first."""
    index = await module.taste.index()
    rows = await module.taste.listed(_me(principal), verdict, limit=limit)
    picks = [Pick(index.works[i], 0.0, None) for i, _ in rows if i in index.works]
    cards = await _cards(module, picks, principal)
    return TasteCards(items=[card.model_copy(update={"verdict": verdict}) for card in cards])


@router.get("/me/media/taste/titles/{object_id}", response_model=TasteVerdictOut)
async def my_verdict(principal: Reader, object_id: UUID, module: Module) -> TasteVerdictOut:
    await module.catalog.get(principal, object_id)  # a title I may see
    verdict = await module.taste.verdict(_me(principal), object_id)
    return TasteVerdictOut(object_id=object_id, verdict=verdict)


@router.put("/me/media/taste/titles/{object_id}", response_model=TasteVerdictOut)
async def judge(principal: Reader, object_id: UUID, body: TasteVerdictIn, module: Module) -> TasteVerdictOut:
    """Say what I think of a title: an episode's or a season's verdict goes to its series."""
    await module.catalog.get(principal, object_id)
    work = await module.taste.judge(_me(principal), object_id, body.verdict)
    return TasteVerdictOut(object_id=work, verdict=body.verdict if work else None)


@router.delete("/me/media/taste/titles/{object_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unjudge(principal: Reader, object_id: UUID, module: Module) -> None:
    await module.catalog.get(principal, object_id)
    await module.taste.unjudge(_me(principal), object_id)


# issue 659: the kinds ticked on the media tab (none: every kind) — « Une envie ? » keeps to them
TickedKinds = Annotated[list[Annotated[str, Field(pattern=r"^[a-z_]{2,20}$")]], Field(max_length=8)]


class MoodIn(BaseModel):
    wish: str = Field(min_length=3, max_length=MAX_WISH)
    kinds: TickedKinds = []


class MoodUnderstood(BaseModel):
    """What the wish was taken to mean — shown so the member sees what was searched."""

    kind: str | None = None
    platform: str | None = None
    genres: list[str] = []
    max_minutes: int | None = None
    min_minutes: int | None = None
    year_from: int | None = None
    year_to: int | None = None
    for_kids: bool = False
    max_age: int | None = None
    rating: Literal["best", "worst"] | None = None
    popularity: Literal["popular", "hidden"] | None = None
    like: list[str] = []


class MoodCard(TasteCard):
    why: str = ""  # the assistant's line: why this title fits the wish


class MoodOut(BaseModel):
    items: list[MoodCard]
    understood: MoodUnderstood


class MoodStatus(BaseModel):
    available: bool


@router.get("/me/media/mood", response_model=MoodStatus)
async def mood_status(principal: Reader, module: Module) -> MoodStatus:
    """Issue 647: whether « Une envie ? » can answer — the assistant is set up (the page hides it else)."""
    return MoodStatus(available=module.mood.available())


async def _mood(principal: Principal, module: Any, body: MoodIn, progress: Progress | None = None) -> MoodOut:
    answer = await module.mood.find(
        principal,
        _me(principal),
        body.wish,
        await module.member_language(principal),
        progress,
        kinds=body.kinds,
    )
    return await _answer(principal, module, answer)


async def _answer(principal: Principal, module: Any, answer: MoodAnswer) -> MoodOut:
    whys = {p.work.id: p.why for p in answer.picks}
    found = await _cards(module, [Pick(p.work, 0.0, None) for p in answer.picks], principal)
    return MoodOut(
        items=[MoodCard(**card.model_dump(), why=whys.get(card.id, "")) for card in found],
        understood=MoodUnderstood(**answer.understood),
    )


@router.post("/me/media/mood", response_model=MoodOut)
async def my_mood(principal: Reader, module: Module, body: MoodIn) -> MoodOut:
    """Issue 647: up to five titles of the library for a wish said in a sentence (« un truc drôle et pas
    trop long avec les enfants »), each with why — picked by the assistant on the member's own budget,
    never a title the viewer may not open."""
    return await _mood(principal, module, body)


def _sse(name: str, data: dict[str, Any]) -> bytes:
    return f"event: {name}\ndata: {json.dumps(data, default=str, ensure_ascii=False)}\n\n".encode()


@router.post(
    "/me/media/mood/stream",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}, "description": "SSE"}},
)
async def my_mood_stream(principal: Reader, module: Module, body: MoodIn) -> StreamingResponse:
    """Issue 647: the same answer, told as it is made — ``step`` events (``model``, ``understand``,
    ``search``, ``choose`` with the candidates' ``count``, ``write``), then ``done`` (a ``MoodOut``) or
    ``error`` (its ``code``: ``ai.rate_limited``, ``ai.budget_exceeded``, ``ai.forbidden``…). Refused
    before streaming (a plain problem) when the assistant cannot answer."""
    if not module.mood.available():
        raise MoodUnavailable("The assistant is not available.")

    async def make(progress: Progress) -> MoodOut:
        return await _mood(principal, module, body, progress)

    return _told(make)


def _told(make: Callable[[Progress], Awaitable[BaseModel]]) -> StreamingResponse:
    queue: asyncio.Queue[tuple[str, dict[str, Any]]] = asyncio.Queue()

    async def progress(step: str, count: int | None) -> None:
        await queue.put(("step", {"step": step} if count is None else {"step": step, "count": count}))

    async def work() -> None:
        try:
            answer = await make(progress)
            await queue.put(("done", answer.model_dump(mode="json")))
        except PortalError as exc:
            await queue.put(("error", {"code": exc.code}))
        except Exception:
            log.warning("mood answer failed")
            await queue.put(("error", {"code": "media.mood_unavailable"}))

    async def stream() -> AsyncIterator[bytes]:
        task = asyncio.create_task(work())
        try:
            while True:
                name, data = await queue.get()
                yield _sse(name, data)
                if name != "step":
                    break
        finally:
            task.cancel()  # the member went away: the answer is not waited for

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


# --- issue 650: « Une envie ? » as questions ------------------------------------------------------------
GuideTopic = Literal[
    "kind", "mood", "genres", "themes", "platform", "length", "era", "reputation", "audience"
]


class GuideChoice(BaseModel):
    """A choice: its ``id`` (a kind, a genre's key, a decade « 1990 », « recent », « short »…), the words
    shown when they are the library's or the assistant's (else the page words it), how many titles it
    leaves, and a mood's theme words and genres (sent back as they came)."""

    id: str = Field(min_length=1, max_length=60)
    label: str = Field(default="", max_length=60)
    count: int | None = None
    themes: list[Annotated[str, Field(max_length=40)]] = Field(default=[], max_length=8)
    genres: list[Annotated[str, Field(max_length=60)]] = Field(default=[], max_length=4)


class GuideAnswer(BaseModel):
    topic: GuideTopic
    choices: list[GuideChoice] = Field(default=[], max_length=12)  # none: « no preference »


class GuideIn(BaseModel):
    answers: list[GuideAnswer] = Field(default=[], max_length=10)
    kinds: TickedKinds = []


class GuideQuestion(BaseModel):
    topic: GuideTopic
    text: str | None = None  # the assistant's words; none: the page's own for the topic
    multiple: bool = False
    choices: list[GuideChoice]


class GuideOut(BaseModel):
    question: GuideQuestion | None = None  # none: enough is known, the titles may be proposed
    matching: int  # the titles the member may open that fit the answers so far
    understood: MoodUnderstood


def _answers(body: GuideIn) -> list[Answer]:
    return [
        Answer(a.topic, [Choice(c.id, c.label, None, list(c.themes), list(c.genres)) for c in a.choices])
        for a in body.answers
    ]


@router.post("/me/media/mood/guide", response_model=GuideOut)
async def my_mood_guide(principal: Reader, module: Module, body: GuideIn) -> GuideOut:
    """Issue 650: the next question for a member who does not know what to look for — the kind first, then
    the one the assistant finds most telling from the answers so far, with the choices the library holds
    (and how many titles each leaves); none once enough is known. Each answer is sent again every time."""
    return await _guide_step(principal, module, body)


@router.post(
    "/me/media/mood/guide/ask",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}, "description": "SSE"}},
)
async def my_mood_guide_ask(principal: Reader, module: Module, body: GuideIn) -> StreamingResponse:
    """Issue 650: the same next question, told as it is made — ``step`` events (``model`` while the model
    loads and reads the answers, ``question`` once it writes), then ``done`` (a ``GuideOut``) or ``error``."""
    if not module.mood.available():
        raise MoodUnavailable("The assistant is not available.")

    async def make(progress: Progress) -> GuideOut:
        return await _guide_step(principal, module, body, progress)

    return _told(make)


async def _guide_step(
    principal: Principal, module: Any, body: GuideIn, progress: Progress | None = None
) -> GuideOut:
    language = await module.member_language(principal)
    step = await module.mood_guide.next(principal, _answers(body), language, progress, body.kinds)
    question = step.question
    return GuideOut(
        question=None
        if question is None
        else GuideQuestion(
            topic=question.topic,
            text=question.text,
            multiple=question.multiple,
            choices=[
                GuideChoice(id=c.id, label=c.label, count=c.count, themes=c.themes, genres=c.genres)
                for c in question.choices
            ],
        ),
        matching=step.matching,
        understood=MoodUnderstood(**step.understood),
    )


@router.post(
    "/me/media/mood/guide/stream",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {"schema": {"type": "string"}}}, "description": "SSE"}},
)
async def my_mood_guide_stream(principal: Reader, module: Module, body: GuideIn) -> StreamingResponse:
    """Issue 650: the titles for the answers given, told as they are found (``search``, ``choose``,
    ``write``, then ``done`` or ``error`` — as « Une envie ? » said in a sentence)."""
    if not module.mood.available():
        raise MoodUnavailable("The assistant is not available.")
    language = await module.member_language(principal)

    async def make(progress: Progress) -> MoodOut:
        index = await module.taste.index()
        criteria, wish = module.mood_guide.wish(_answers(body), index, body.kinds)
        answer = await module.mood.choose(principal, _me(principal), criteria, wish, language, progress)
        return await _answer(principal, module, answer)

    return _told(make)
