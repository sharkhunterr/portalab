"""Spec 033: watch parties — a pool drawn from the libraries only, kept by the filters and every
participant's restrictions; votes hidden until a match; unanimity or a majority; the party closes at its
screening time with its matches or the closest titles; invitations, profiles, management and privacy."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Any
from uuid import UUID

import httpx
from fastapi import FastAPI
from sqlalchemy import select, update

from portalab.capabilities.media.testkit import library_record
from portalab.capabilities.notifications import NOTIFY
from portalab.capabilities.visibility import PREFERENCE_CAPABILITY
from portalab.core.authz_port import Principal
from portalab.core.time import FixedClock
from portalab.modules.media.models import (
    MediaObject,
    ObjectMetadata,
    UserProgress,
    WatchParty,
    WatchPartyVote,
)
from portalab.modules.media.participant import MediaParticipant
from portalab.modules.media.watchparty.calendar import WatchPartyCalendarSource
from tests.integration.community.conftest import ProgressionPreferences
from tests.integration.content.conftest import Outbox
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

BASE = "/api/v1/me/watch-parties"
FAMILY = [f"Family {n}" for n in range(12)]  # for everyone
ADULT = [f"Thriller {n}" for n in range(6)]  # rated 16


def actor(n: int) -> dict[str, str]:
    return {"name": f"Actor {n}", "role": "Role", "department": "cast", "image": f"/a{n}.jpg"}


async def _library(media: MediaHarness, clock: FixedClock) -> dict[str, UUID]:
    one = media.service(1)
    media.library(one)
    records = [library_record(f"f{n}", title=t, year=2000 + n) for n, t in enumerate(FAMILY)]
    records += [library_record(f"a{n}", title=t, year=2020) for n, t in enumerate(ADULT)]
    records += [library_record("s1", kind="series", title="A Series")]
    await media.module.library.upsert(records, one)
    async with media.database.unit_of_work() as uow:
        ids = {t: i for t, i in (await uow.session.execute(select(MediaObject.title, MediaObject.id))).all()}
        await uow.session.execute(update(MediaObject).values(available=True))
        for title, object_id in ids.items():
            uow.session.add(
                ObjectMetadata(
                    object_id=object_id,
                    provider="tmdb",
                    status="found",
                    language="fr",
                    data={
                        "certification": "16" if title in ADULT else "Tous publics",
                        "genres": ["Thriller"] if title in ADULT else ["Comédie", "Familial"],
                        "countries": ["US"] if title in ADULT else ["FR"],
                        "vote_average": 6.0 + (FAMILY.index(title) / 10 if title in FAMILY else 0),
                        "runtime_min": 95,
                        "poster": "/poster.jpg",
                        "people": [
                            {"name": "Director", "role": "Director", "department": "directing"},
                            *(actor(n) for n in range(7)),
                        ],
                    },
                    fetched_at=clock.now(),
                )
            )
    return ids


@asynccontextmanager
async def as_member(app: FastAPI, name: str) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://portal.test") as c:
        await login(c, name)
        yield c


def outbox(media: MediaHarness) -> Outbox:
    box = Outbox()
    media.module.capabilities.provide(NOTIFY, box, instance_ref="test.outbox", owner="test")
    return box


def at(clock: FixedClock, hours: float = 4) -> str:
    return (clock.now() + timedelta(hours=hours)).isoformat()


async def _create(client: httpx.AsyncClient, clock: FixedClock, **body: Any) -> UUID:
    payload = {"kind": "movie", "deck_size": 12, "screening_at": at(clock)} | body
    res = await client.post(BASE, json=payload)
    assert res.status_code == 201, res.text
    return UUID(res.json()["id"])


async def _swipe(
    client: httpx.AsyncClient, party: UUID, like: set[str] | None = None
) -> list[dict[str, Any]]:
    """Answers the whole deck: likes the titles named in ``like`` (all when None)."""
    deck = (await client.get(f"{BASE}/{party}/deck")).json()["cards"]
    out = []
    for card in deck:
        liked = like is None or card["title"] in like
        res = await client.post(f"{BASE}/{party}/votes", json={"object_id": card["id"], "liked": liked})
        assert res.status_code == 200, res.text
        out.append(res.json())
    return out


async def test_the_pool_is_library_titles_kept_by_the_filters(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    await _library(media, clock)
    await users(app, media, "zoe")
    async with as_member(app, "zoe") as zoe:
        facets = (await zoe.get(f"{BASE}/facets", params={"kind": "movie"})).json()
        assert facets["total"] == 18 and "FR" in facets["countries"]
        assert {"key": "comedie", "label": "Comédie"} in facets["genres"]
        count = await zoe.post(f"{BASE}/preview", json={"kind": "movie", "filters": {"genres": ["comédie"]}})
        assert count.json() == {"count": 12}
        count = await zoe.post(f"{BASE}/preview", json={"kind": "movie", "filters": {"max_age": 12}})
        assert count.json() == {"count": 12}
        assert (await zoe.post(f"{BASE}/preview", json={"kind": "series"})).json() == {"count": 1}
        # fewer than five titles: no party
        res = await zoe.post(BASE, json={"kind": "series", "deck_size": 10, "screening_at": at(clock)})
        assert res.status_code == 400 and res.json()["code"] == "watchparty.too_few"
        # the screening is at least 15 minutes ahead, the deck 10 to 100
        res = await zoe.post(BASE, json={"kind": "movie", "screening_at": at(clock, 0.1)})
        assert res.json()["code"] == "watchparty.screening"
        assert (
            await zoe.post(BASE, json={"kind": "movie", "deck_size": 5, "screening_at": at(clock)})
        ).status_code == 422
        party = await _create(zoe, clock, filters={"countries": ["FR"]})
        deck = (await zoe.get(f"{BASE}/{party}/deck")).json()
        assert deck["total"] == 12 and deck["answered"] == 0
        assert {c["title"] for c in deck["cards"]} <= set(FAMILY)
        first = deck["cards"][0]
        assert first["poster"] == "/poster.jpg"
        assert [p["name"] for p in first["cast"]] == [f"Actor {n}" for n in range(5)]  # the first five roles
        assert first["cast"][0]["image"] == "/a0.jpg"


async def test_unanimous_match_with_hidden_votes(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    await _library(media, clock)
    people = await users(app, media, "zoe", "max")
    box = outbox(media)
    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_:
        invitable = (await zoe.get(f"{BASE}/invitable")).json()
        assert str(people["max"]) in {m["id"] for m in invitable["members"]}
        party = await _create(zoe, clock, filters={"countries": ["FR"]}, members=[str(people["max"])])
        assert any(r.template_key == "media:notify.watchparty.invited" for r in box.sent)
        # max is invited: the party is his to see, not to swipe yet
        assert (await max_.get(f"{BASE}/{party}/deck")).status_code == 403
        assert (await max_.post(f"{BASE}/{party}/answer", json={"accept": True})).status_code == 204

        await _swipe(zoe, party, like={"Family 1", "Family 2"})
        view = (await max_.get(f"{BASE}/{party}")).json()
        assert view["match_list"] == [] and view["matches"] == 0  # zoe's likes are not told
        assert "likes" not in str(view["participants_list"])
        answers = await _swipe(max_, party, like={"Family 2", "Family 3"})
        matched = [a["match"]["card"]["title"] for a in answers if a["match"]]
        assert matched == ["Family 2"]
        assert answers[-1]["finished"] is True
        view = (await zoe.get(f"{BASE}/{party}")).json()
        assert [m["card"]["title"] for m in view["match_list"]] == ["Family 2"]
        assert view["match_list"][0]["likes"] == 2
        assert any(r.template_key == "media:notify.watchparty.matched" for r in box.sent)
        events = [kind for kind, _, _ in await media.events("media.watchparty")]
        assert events.count("media.watchparty.finished") == 2 and "media.watchparty.matched" in events

        # someone outside the party learns nothing of it
    await users(app, media, "eve")
    async with as_member(app, "eve") as eve:
        assert (await eve.get(f"{BASE}/{party}")).status_code == 404
        assert (
            await eve.post(f"{BASE}/{party}/votes", json={"object_id": str(party), "liked": True})
        ).status_code == 404


async def test_undo_and_majority(app: FastAPI, media: MediaHarness, clock: FixedClock) -> None:
    await _library(media, clock)
    people = await users(app, media, "zoe", "max", "ana")
    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_, as_member(app, "ana") as ana:
        bad = await zoe.post(
            BASE,
            json={
                "kind": "movie",
                "deck_size": 10,
                "rule_min": 4,
                "screening_at": at(clock),
                "members": [str(people["max"]), str(people["ana"])],
            },
        )
        assert bad.json()["code"] == "watchparty.rule"
        party = await _create(
            zoe,
            clock,
            rule_min=2,
            filters={"countries": ["FR"]},
            members=[str(people["max"]), str(people["ana"])],
        )
        for c in (max_, ana):
            await c.post(f"{BASE}/{party}/answer", json={"accept": True})
        card = (await zoe.get(f"{BASE}/{party}/deck")).json()["cards"][0]
        await zoe.post(f"{BASE}/{party}/votes", json={"object_id": card["id"], "liked": True})
        undone = await zoe.delete(f"{BASE}/{party}/votes/last")
        assert undone.json() == {"object_id": card["id"]}
        assert (await zoe.delete(f"{BASE}/{party}/votes/last")).status_code == 404
        await zoe.post(f"{BASE}/{party}/votes", json={"object_id": card["id"], "liked": True})
        res = await max_.post(f"{BASE}/{party}/votes", json={"object_id": card["id"], "liked": True})
        assert res.json()["match"]["likes"] == 2  # 2 of 3: a match before ana answers
        # the vote that made the match stays
        assert (await max_.delete(f"{BASE}/{party}/votes/last")).json()["code"] == "watchparty.undo_match"


async def test_closing_at_the_screening(app: FastAPI, media: MediaHarness, clock: FixedClock) -> None:
    await _library(media, clock)
    people = await users(app, media, "zoe", "max")
    box = outbox(media)
    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_:
        party = await _create(zoe, clock, filters={"countries": ["FR"]}, members=[str(people["max"])])
        await max_.post(f"{BASE}/{party}/answer", json={"accept": True})
        await _swipe(zoe, party, like={"Family 4", "Family 5"})
        deck = (await max_.get(f"{BASE}/{party}/deck")).json()["cards"]
        await max_.post(f"{BASE}/{party}/votes", json={"object_id": deck[0]["id"], "liked": False})

        clock.advance(timedelta(hours=2, minutes=30))
        assert (await media.module.watch_parties.tick()) == {"reminded": 1, "closed": 0}
        assert [r.audience.ids for r in box.sent if r.template_key.endswith(".reminder")] == [
            (people["max"],)
        ]
        assert (await media.module.watch_parties.tick())["reminded"] == 0  # once
        clock.advance(timedelta(hours=2))
        assert (await media.module.watch_parties.tick())["closed"] == 1
        view = (await max_.get(f"{BASE}/{party}")).json()
        assert view["state"] == "closed" and view["result"]["matches"] == []
        assert [t["card"]["title"] for t in view["result"]["closest"]] == ["Family 5", "Family 4"]
        res = await max_.post(f"{BASE}/{party}/votes", json={"object_id": deck[1]["id"], "liked": True})
        assert res.json()["code"] == "watchparty.closed"
        assert any(r.template_key.endswith(".closed") for r in box.sent)


async def test_close_early_with_the_one_and_manage(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    await _library(media, clock)
    people = await users(app, media, "zoe", "max")
    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_:
        party = await _create(zoe, clock, filters={"countries": ["FR"]}, members=[str(people["max"])])
        await max_.post(f"{BASE}/{party}/answer", json={"accept": True})
        await _swipe(zoe, party)
        await _swipe(max_, party, like={"Family 7"})
        chosen = (await zoe.get(f"{BASE}/{party}")).json()["match_list"][0]["card"]["id"]
        # only the creator manages
        assert (await max_.post(f"{BASE}/{party}/close", json={"chosen_id": chosen})).status_code == 403
        assert (await max_.post(f"{BASE}/{party}/leave")).status_code == 204
        assert (await zoe.patch(f"{BASE}/{party}", json={"screening_at": at(clock, 6)})).status_code == 204
        res = await zoe.post(f"{BASE}/{party}/close", json={"chosen_id": chosen})
        assert res.status_code == 204, res.text
        view = (await zoe.get(f"{BASE}/{party}")).json()
        assert view["state"] == "closed" and view["chosen"]["id"] == chosen
        assert view["result"]["matches"][0]["card"]["id"] == chosen
        listed = (await zoe.get(BASE)).json()["items"]
        assert listed[0]["id"] == str(party) and listed[0]["state"] == "closed"
        other = await _create(zoe, clock, filters={"countries": ["FR"]})
        assert (await zoe.post(f"{BASE}/{other}/cancel")).status_code == 204
        assert (await zoe.get(f"{BASE}/{other}")).json()["state"] == "cancelled"
        # the calendar's registry is shared by the test modules: the source is asked directly
        items = await WatchPartyCalendarSource(media.module.watch_parties).items(
            clock.now(), clock.now() + timedelta(days=1), Principal(user_id=people["zoe"]), _ctx()
        )
        assert [i.source_id for i in items.items] == [str(party)]


def _ctx() -> Any:
    from portalab.capabilities.i18n import LocaleContext

    return LocaleContext(language="fr")


async def test_a_childs_restrictions_apply_to_everyone(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    await _library(media, clock)
    people = await users(app, media, "zoe")
    lea = await app.state.household_module.service.create(
        Principal(user_id=people["zoe"]), display_name="Léa", kind="child", color=None, pin=None
    )
    lea_id = UUID(str(lea["id"]))
    async with as_member(app, "zoe") as zoe:
        assert (await zoe.post(f"{BASE}/preview", json={"kind": "movie"})).json() == {"count": 18}
        count = await zoe.post(f"{BASE}/preview", json={"kind": "movie", "profiles": [str(lea_id)]})
        assert count.json() == {"count": 12}  # the thrillers kept from Léa are out for everyone
        invitable = (await zoe.get(f"{BASE}/invitable")).json()
        assert [p["id"] for p in invitable["profiles"]] == [str(lea_id)]
        party = await _create(zoe, clock, deck_size=18, profiles=[str(lea_id)])
        cards = (await zoe.get(f"{BASE}/{party}/deck")).json()["cards"]
        assert len(cards) == 12 and not {c["title"] for c in cards} & set(ADULT)
        view = (await zoe.get(f"{BASE}/{party}")).json()
        assert view["household"] == [str(lea_id)]  # « Pass the phone »: Léa swipes on this device
        assert (await zoe.post("/api/v1/household/switch", json={"user_id": str(lea_id)})).status_code == 200
        assert len((await zoe.get(f"{BASE}/{party}/deck")).json()["cards"]) == 12
        # a profile of someone else's household is not mine to bring
    people |= await users(app, media, "max")
    async with as_member(app, "max") as max_:
        res = await max_.post(f"{BASE}/preview", json={"kind": "movie", "profiles": [str(lea_id)]})
        assert res.json()["code"] == "watchparty.invitee"


async def _child(app: FastAPI, master: UUID, name: str) -> UUID:
    profile = await app.state.household_module.service.create(
        Principal(user_id=master), display_name=name, kind="child", color=None, pin=None
    )
    return UUID(str(profile["id"]))


async def test_a_party_is_gated_when_read_and_closed_to_who_declined(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    """Issue 527: what a participant reads of a party (its matches, « the one », in « my parties » and the
    calendar) is kept by their own restrictions, an invitation not answered yet too; who declined or left
    sees it no more; « the one » withdrawn by a restricted profile joining is chosen no more."""
    await _library(media, clock)
    people = await users(app, media, "zoe", "max", "ana")
    tom = await _child(app, people["max"], "Tom")
    lea = await _child(app, people["zoe"], "Léa")
    households = app.state.household_module.service
    await households.set_economy(Principal(user_id=people["max"]), "dispatch")  # Tom in the community
    await households.change(Principal(user_id=people["max"]), tom, community_visible=True)
    async with as_member(app, "zoe") as zoe, as_member(app, "ana") as ana, as_member(app, "max") as max_:
        party = await _create(zoe, clock, deck_size=18, members=[str(people["ana"])])
        assert (await ana.post(f"{BASE}/{party}/answer", json={"accept": True})).status_code == 204
        await _swipe(zoe, party, like={"Thriller 0"})
        await _swipe(ana, party, like={"Thriller 0"})
        thriller = (await zoe.get(f"{BASE}/{party}")).json()["match_list"][0]["card"]["id"]
        assert (await zoe.patch(f"{BASE}/{party}", json={"chosen_id": thriller})).status_code == 204
        # Tom, a child of another household, invited afterwards: what he reads is kept by his restrictions
        res = await zoe.post(f"{BASE}/{party}/participants", json={"members": [str(tom)]})
        assert res.status_code == 204, res.text
        assert (await max_.post("/api/v1/household/switch", json={"user_id": str(tom)})).status_code == 200
        view = (await max_.get(f"{BASE}/{party}")).json()
        assert view["me"]["state"] == "invited"
        assert view["match_list"] == [] and view["chosen"] is None
        assert [p["chosen"] for p in (await max_.get(BASE)).json()["items"]] == [None]
        start, end = clock.now(), clock.now() + timedelta(days=1)
        shown = await media.module.watch_parties.calendar(Principal(user_id=tom), start, end)
        assert [p["chosen"] for p in shown] == [None]
        assert (await zoe.get(f"{BASE}/{party}")).json()["chosen"]["id"] == thriller  # zoe's to see
        # declined: the party is no more his to read
        assert (await max_.post(f"{BASE}/{party}/answer", json={"accept": False})).status_code == 204
        assert (await max_.get(f"{BASE}/{party}")).status_code == 404
        assert (await max_.post(f"{BASE}/{party}/leave")).status_code == 404
        # ana left: the same
        assert (await ana.post(f"{BASE}/{party}/leave")).status_code == 204
        assert (await ana.get(f"{BASE}/{party}")).status_code == 404
        assert (await ana.get(f"{BASE}/{party}/deck")).status_code == 404
        # Léa joins: the thrillers are withdrawn, « the one » with them
        res = await zoe.post(f"{BASE}/{party}/participants", json={"profiles": [str(lea)]})
        assert res.status_code == 204, res.text
        assert (await zoe.get(f"{BASE}/{party}")).json()["chosen"] is None
    async with media.database.session() as session:
        assert (await session.get(WatchParty, party)).chosen_id is None  # type: ignore[union-attr]


async def test_an_anonymous_member_is_neither_found_nor_invited(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    """Issue 527: as in the members directory (issue 347), a member who keeps their progression to themself
    is never offered as an invitee, by a search neither, nor accepted as one."""
    await _library(media, clock)
    people = await users(app, media, "zoe", "max", "ana")
    preferences = ProgressionPreferences()
    media.module.capabilities.provide(
        PREFERENCE_CAPABILITY,
        preferences,
        instance_ref="fake013",
        owner="module:test",
        metadata={"datum_classes": ["progression"]},
    )
    await preferences.set_preference(people["max"], "progression", None, "private")
    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_:
        ids = {m["id"] for m in (await zoe.get(f"{BASE}/invitable")).json()["members"]}
        assert str(people["ana"]) in ids and str(people["max"]) not in ids
        assert (await zoe.get(f"{BASE}/invitable", params={"q": "max"})).json()["members"] == []
        res = await zoe.post(f"{BASE}/preview", json={"kind": "movie", "members": [str(people["max"])]})
        assert res.json()["code"] == "watchparty.invitee"
        body = {"kind": "movie", "deck_size": 12, "screening_at": at(clock), "members": [str(people["max"])]}
        assert (await zoe.post(BASE, json=body)).json()["code"] == "watchparty.invitee"
        party = await _create(zoe, clock)
        res = await zoe.post(f"{BASE}/{party}/participants", json={"members": [str(people["max"])]})
        assert res.json()["code"] == "watchparty.invitee"
        # max still invites whom he sees: being anonymous hides him, not the others from him
        ids = {m["id"] for m in (await max_.get(f"{BASE}/invitable")).json()["members"]}
        assert {str(people["zoe"]), str(people["ana"])} <= ids


async def test_the_preview_tells_nothing_of_an_invited_members_history_nor_age(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    """Issue 527: the pool is narrowed by the restrictions and the history of those joining from the start
    only (the creator and their household's profiles) — comparing the counts with and without an invited
    member tells nothing of what they saw nor of a child's age limit; a child invited from another
    household has their restrictions applied when they accept."""
    ids = await _library(media, clock)
    people = await users(app, media, "zoe", "max", "ana")
    tom = await _child(app, people["max"], "Tom")
    lea = await _child(app, people["zoe"], "Léa")
    households = app.state.household_module.service
    await households.set_economy(Principal(user_id=people["max"]), "dispatch")
    await households.change(Principal(user_id=people["max"]), tom, community_visible=True)
    async with media.database.unit_of_work() as uow:
        for user in (people["zoe"], people["max"]):  # both saw Family 0, ana did not
            uow.session.add(
                UserProgress(
                    user_id=user,
                    object_id=ids["Family 0"],
                    resume_position_s=0,
                    percent=1,
                    state="finished",
                    last_occurred_at=clock.now(),
                    finished_at=clock.now(),
                )
            )

    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_:

        async def count(**body: Any) -> int:
            res = await zoe.post(f"{BASE}/preview", json={"kind": "movie"} | body)
            assert res.status_code == 200, res.text
            return int(res.json()["count"])

        alone = await count()
        assert alone == 17  # what zoe saw herself is out
        assert await count(members=[str(people["max"])]) == alone
        assert await count(members=[str(people["ana"])]) == alone
        assert await count(members=[str(tom)]) == alone  # Tom's age limit is not told
        assert await count(profiles=[str(lea)]) == 12  # zoe's own child: her restrictions and history count
        party = await _create(zoe, clock, deck_size=17, members=[str(tom)])
        assert (await zoe.get(f"{BASE}/{party}/deck")).json()["total"] == 17
        # Tom accepts: the thrillers kept from him are withdrawn for everyone
        assert (await max_.post("/api/v1/household/switch", json={"user_id": str(tom)})).status_code == 200
        assert (await max_.post(f"{BASE}/{party}/answer", json={"accept": True})).status_code == 204
        deck = (await zoe.get(f"{BASE}/{party}/deck")).json()
        assert deck["total"] == 11 and not {c["title"] for c in deck["cards"]} & set(ADULT)


async def test_a_members_data_is_exported_and_erased(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    await _library(media, clock)
    people = await users(app, media, "zoe", "max")
    async with as_member(app, "zoe") as zoe, as_member(app, "max") as max_:
        party = await _create(zoe, clock, filters={"countries": ["FR"]}, members=[str(people["max"])])
        await max_.post(f"{BASE}/{party}/answer", json={"accept": True})
        await _swipe(max_, party, like=set())
    participant = MediaParticipant(media.database)
    kinds = {r.category for r in await participant.export(people["max"])}
    assert {"media.watch_party", "media.watch_party_vote"} <= kinds
    await participant.erase(people["max"], "delete")  # type: ignore[arg-type]
    async with media.database.session() as session:
        assert (await session.execute(select(WatchPartyVote))).first() is None
    await participant.erase(people["zoe"], "delete")  # type: ignore[arg-type]
    async with media.database.session() as session:
        assert (await session.execute(select(WatchParty))).first() is None
