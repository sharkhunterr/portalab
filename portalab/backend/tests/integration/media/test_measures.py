"""Issue 684 — an administrator warns, restricts, bans and deletes a member: the portal's parts close and
open again, the services' accounts follow (one that does not answer is asked again, an old answer is never
believed), the limits come back as they were, and nobody reaches an administrator."""

from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select, text

from portalab.capabilities.conduct import LETTER
from portalab.capabilities.i18n import RENDERER
from portalab.capabilities.media import REQUEST_QUOTAS, REQUESTS
from portalab.capabilities.media.access import SERVICE_ACCESS
from portalab.capabilities.media.testkit import FakeRequests
from portalab.capabilities.privacy_participants import ErasureMode
from portalab.capabilities.results import Stale
from portalab.capabilities.terms import RULES, RuleBook, ServerRule
from portalab.core.time import FixedClock
from portalab.modules.media.models import AccessCut, Measure, QuotaHold, UserLink
from portalab.modules.media.participant import MediaParticipant
from tests.integration.identity.helpers import PASSWORD, login
from tests.integration.media.conftest import MediaHarness, users
from tests.integration.media.test_seerr_quotas import FakeQuotas

pytestmark = pytest.mark.integration


class FakeAccess:
    def __init__(self, *, password: bool = False, protected: bool = False) -> None:
        self.state = "open"
        self.down = self.stale = False
        self.calls: list[str] = []
        self.password, self.protected = password, protected

    def _call(self, name: str) -> None:
        self.calls.append(name)
        if self.down:
            raise ConnectionError("down")

    async def snapshot(self, account: str) -> Any:
        self._call("snapshot")
        return {"protected": True} if self.protected else {"had": self.state}

    async def cut(self, account: str, before: Any, *, lock: bool) -> Any:
        self._call("lock" if lock else "cut")
        if self.stale:
            from datetime import UTC, datetime

            return Stale(value=True, as_of=datetime.now(UTC), reason="unavailable")
        self.state = "locked" if lock else "cut"
        return self.password and lock

    async def restore(self, account: str, before: Any) -> bool:
        self._call("restore")
        self.state = before["had"]
        return True

    async def delete(self, account: str) -> bool:
        self._call("delete")
        self.state = "deleted"
        return True

    async def new_password(self, account: str) -> bytes:
        self._call("password")
        return b"fresh-one"


class Words:
    def t(self, key: str, ctx: Any, values: Any = None, *, namespace: str = "") -> str:
        return " ".join([key, *(str(v) for v in (values or {}).values())])


class FakeLetter:
    def __init__(self) -> None:
        self.sent: list[tuple[str, str, Any, tuple[Any, ...], str | None]] = []

    async def ready(self) -> bool:
        return True

    async def send(
        self,
        user: UUID,
        address: str,
        subject: str,
        body: str,
        *,
        blocks: Any = (),
        said: Any = None,
        link: str | None = None,
    ) -> bool:
        self.sent.append((address, body, said, tuple(blocks), link))
        return True


class Scene:
    def __init__(self, media: MediaHarness, ids: dict[str, UUID]) -> None:
        self.media, self.ids = media, ids
        self.plex, self.books = FakeAccess(), FakeAccess(password=True)
        self.quotas, self.letter = FakeQuotas(), FakeLetter()
        self.services = {
            name: media.service(n, name) for n, name in ((1, "plex"), (2, "books"), (3, "seerr"))
        }
        media.provide(SERVICE_ACCESS, self.services["plex"], self.plex)
        media.provide(SERVICE_ACCESS, self.services["books"], self.books)
        media.provide(REQUESTS, self.services["seerr"], FakeRequests())
        media.provide(REQUEST_QUOTAS, self.services["seerr"], self.quotas)
        media.ev.full.identity.capabilities.provide(LETTER, self.letter, instance_ref="t", owner="t")
        media.ev.full.identity.capabilities.provide(RENDERER, Words(), instance_ref="t", owner="t")
        self.path = f"/api/v1/admin/members/{ids['tom']}/measures"

    def id(self, name: str) -> str:
        return str(self.services[name].service_id)

    async def link(self, user: str, **accounts: str) -> None:
        async with self.media.database.unit_of_work() as uow:
            for name, account in accounts.items():
                uow.session.add(
                    UserLink(
                        user_id=self.ids[user],
                        service_id=self.services[name].service_id,
                        external_user_id=account,
                        verified=True,
                        created_at=self.media.module.clock.now(),  # type: ignore[union-attr]
                    )
                )


@pytest.fixture
async def scene(app: FastAPI, media: MediaHarness, client: httpx.AsyncClient) -> Scene:
    ids = await users(app, media, "tom", "lea", admin="boss")
    found = Scene(media, ids)
    async with media.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE identity.users SET email = 'tom@example.org' WHERE id = :id"), {"id": ids["tom"]}
        )
    await found.link("tom", plex="42", books="3", seerr="7")
    await login(client, "boss")
    return found


def member_client(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://portal.test")


async def _permissions(client: httpx.AsyncClient) -> set[str]:
    return set((await client.get("/api/v1/me/permissions")).json()["permissions"])


async def test_a_warning_is_previewed_read_and_closes_nothing(
    app: FastAPI, client: httpx.AsyncClient, scene: Scene
) -> None:
    empty = await client.post(scene.path, json={"kind": "warning"})
    assert empty.status_code == 422 and empty.json()["code"] == "media.measure_empty"
    body = {
        "kind": "warning",
        "rule": "Simultaneous Location",
        "message": "One account, one person.",
        "channels": ["portal", "email"],
    }
    preview = (await client.post(f"{scene.path}/preview", json=body)).json()
    assert preview["blocks"][0]["lines"] == [{"text": "Simultaneous Location", "why": ""}]
    assert "Simultaneous Location" in preview["notification"] and not scene.letter.sent
    answer = await client.post(scene.path, json=body)
    assert answer.status_code == 201, answer.text
    measure = answer.json()["measures"][0]
    assert measure["emailed"] is True and measure["author"] == "boss" and not measure["active"]
    assert scene.letter.sent[0][1] == preview["body"] and scene.letter.sent[0][2][1] == body["message"]
    assert scene.plex.calls == []
    async with member_client(app) as tom:
        await login(tom, "tom")
        mine = (await tom.get("/api/v1/me/measures")).json()
        assert [m["message"] for m in mine] == [body["message"]]
        assert "created_by" not in mine[0]  # the member is not told which administrator
        assert (await tom.post(f"/api/v1/me/measures/{mine[0]['id']}/read")).status_code == 204
        assert (await tom.get("/api/v1/me/measures")).json() == []
        assert (await tom.get(scene.path)).status_code == 403
        assert (await tom.post(scene.path, json=body)).status_code == 403
    async with member_client(app) as lea:
        await login(lea, "lea")
        assert (await lea.post(f"/api/v1/me/measures/{mine[0]['id']}/read")).status_code == 404


async def test_a_restriction_closes_what_it_says_then_ends_by_itself(
    app: FastAPI, client: httpx.AsyncClient, scene: Scene, clock: FixedClock
) -> None:
    async with member_client(app) as tom:
        await login(tom, "tom")
        before = await _permissions(tom)
        assert {"media.play", "media.request"} <= before
        end = (clock.now() + timedelta(days=7)).isoformat()
        body = {
            "kind": "restriction",
            "features": ["player"],
            "services": [scene.id("plex")],
            "quota": {"movie": {"limit": 1, "days": 30}},
            "ends_at": end,
        }
        answer = await client.post(scene.path, json=body)
        assert answer.status_code == 201, answer.text
        after = await _permissions(tom)
        assert "media.play" not in after and "media.request" in after
        assert scene.plex.state == "cut" and scene.books.calls == []
        assert (scene.quotas.set[-1][0], scene.quotas.set[-1][1].movie_limit) == ("7", 1)
        assert scene.quotas.set[-1][1].movie_days == 30
        assert await scene.media.module.measures.sweep() == 0
        clock.advance(timedelta(days=7, minutes=1))
        await login(tom, "tom")  # the session ended meanwhile
        assert await _permissions(tom) == before  # at once, before the job
        assert await scene.media.module.measures.sweep() == 1
        assert scene.plex.state == "open"
        assert (scene.quotas.set[-1][1].movie_limit, scene.quotas.set[-1][1].movie_days) == (2, 7)
        async with scene.media.database.session() as session:
            assert (await session.scalars(select(QuotaHold))).all() == []


async def test_a_ban_survives_a_service_that_is_down(
    app: FastAPI, client: httpx.AsyncClient, scene: Scene
) -> None:
    scene.plex.down = True
    async with member_client(app) as tom:
        await login(tom, "tom")
        answer = await client.post(
            scene.path, json={"kind": "ban", "rule": "Sharing", "channels": ["portal", "email"]}
        )
        assert answer.status_code == 201, answer.text
        assert (await tom.get("/api/v1/me")).status_code == 401  # signed out everywhere
        again = await tom.post("/api/v1/auth/login", json={"login": "tom", "password": PASSWORD})
        assert again.status_code in (401, 403)
    found = answer.json()
    assert found["state"] == "suspended" and scene.letter.sent  # told, though suspended by then
    states = {
        a["name"] if a["name"] != "?" else a["service_id"]: (a["state"], a["error"])
        for a in found["accounts"]
    }
    assert states == {scene.id("plex"): ("cutting", "unavailable"), scene.id("books"): ("cut", None)}
    scene.plex.down, scene.plex.stale = False, True  # an answer from before is no answer
    retried = (await client.post(f"{scene.path}/retry")).json()
    assert {a["state"] for a in retried["accounts"] if a["error"]} == {"cutting"}
    scene.plex.stale = False
    await scene.media.module.measures.sweep()
    assert scene.plex.state == "locked" and scene.books.calls.count("lock") == 1
    twice = await client.post(scene.path, json={"kind": "ban"})
    assert twice.status_code == 409 and twice.json()["code"] == "media.measure_banned"

    ban = found["measures"][0]["id"]
    lifted = (await client.post(f"{scene.path}/{ban}/lift")).json()
    assert lifted["state"] == "active" and scene.plex.state == scene.books.state == "open"
    assert [(a["service_id"], a["needs_password"]) for a in lifted["accounts"]] == [(scene.id("books"), True)]
    path = f"/api/v1/admin/members/{scene.ids['tom']}/services/{scene.id('books')}/password"
    assert (await client.post(path)).json() == {"password": "fresh-one"}
    assert (await client.post(path)).status_code == 404  # once
    async with scene.media.database.session() as session:
        kept = await session.scalar(
            text("SELECT count(*) FROM media.access_cuts WHERE before::text ~ 'fresh'")
        )
        assert kept == 0


async def test_a_restricted_service_stays_closed_when_the_ban_is_lifted(
    client: httpx.AsyncClient, scene: Scene
) -> None:
    await client.post(scene.path, json={"kind": "restriction", "services": [scene.id("plex")]})
    banned = (await client.post(scene.path, json={"kind": "ban"})).json()
    assert scene.plex.calls == ["snapshot", "cut", "lock"]  # what it had is read once, before the first cut
    await client.post(f"{scene.path}/{banned['measures'][0]['id']}/lift")
    assert scene.plex.state == "locked" and "restore" not in scene.plex.calls
    assert scene.books.state == "open"
    await client.post(f"{scene.path}/{banned['measures'][1]['id']}/lift")
    assert scene.plex.state == "open"


async def test_only_a_banned_member_is_deleted_by_their_name(client: httpx.AsyncClient, scene: Scene) -> None:
    early = await client.post(f"{scene.path}/deletion", json={"name": "tom"})
    assert early.status_code == 409 and early.json()["code"] == "media.measure_not_banned"
    ban = (await client.post(scene.path, json={"kind": "ban"})).json()["measures"][0]["id"]
    wrong = await client.post(f"{scene.path}/deletion", json={"name": "lea"})
    assert wrong.status_code == 422 and "delete" not in scene.plex.calls
    done = await client.post(f"{scene.path}/deletion", json={"name": "Tom"})
    assert done.status_code == 200 and done.json()["due_at"]
    assert scene.plex.state == scene.books.state == "deleted"
    found = (await client.get(scene.path)).json()
    assert found["state"] == "pending_deletion" and {a["state"] for a in found["accounts"]} == {"deleted"}
    assert (await client.post(f"{scene.path}/{ban}/lift")).status_code == 409
    participant = MediaParticipant(scene.media.database)
    assert any(r.category == "media.measure" for r in await participant.export(scene.ids["tom"]))
    mode: ErasureMode = "anonymize"  # type: ignore[assignment]
    await participant.erase(scene.ids["tom"], mode)
    async with scene.media.database.session() as session:
        for model in (Measure, AccessCut, QuotaHold):
            assert (await session.scalars(select(model))).all() == []


async def test_nobody_reaches_an_administrator_nor_themselves(
    app: FastAPI, media: MediaHarness, client: httpx.AsyncClient, scene: Scene
) -> None:
    mine = await client.post(f"/api/v1/admin/members/{scene.ids['boss']}/measures", json={"kind": "ban"})
    assert mine.status_code == 409 and mine.json()["code"] == "media.measure_self"
    unknown = await client.post(f"/api/v1/admin/members/{uuid4()}/measures", json={"kind": "ban"})
    assert unknown.status_code == 404
    for body in (
        {"kind": "restriction"},
        {"kind": "ban", "features": ["player"]},
        {"kind": "restriction", "quota": {"movie": {"limit": 0, "days": 7}}},  # Seerr's 0 is « no limit »
        {"kind": "restriction", "features": ["support"]},
        {"kind": "ban", "ends_at": "2001-01-01T00:00:00Z"},
    ):
        assert (await client.post(scene.path, json=body)).status_code == 422, body
    lea = f"/api/v1/admin/members/{scene.ids['lea']}/measures"
    unlinked = await client.post(lea, json={"kind": "restriction", "services": [scene.id("plex")]})
    assert unlinked.status_code == 409 and unlinked.json()["code"] == "media.measure_not_linked"
    found = (await client.get(lea)).json()
    assert {s["linked"] for s in found["services"]} == {False} and found["quota"] is False


async def test_a_service_s_own_administrator_is_left_alone(client: httpx.AsyncClient, scene: Scene) -> None:
    scene.plex.protected = True
    found = (await client.post(scene.path, json={"kind": "ban"})).json()
    plex = next(a for a in found["accounts"] if a["service_id"] == scene.id("plex"))
    assert plex["error"] == "protected" and scene.plex.calls == ["snapshot"]
    await scene.media.module.measures.sweep()
    assert scene.plex.calls == ["snapshot"]  # no use asking again
    await client.post(f"{scene.path}/{found['measures'][0]['id']}/lift")
    assert scene.plex.calls == ["snapshot"]  # nothing was cut: nothing to give back


async def test_a_member_reactivated_from_the_list_gets_the_services_back(
    client: httpx.AsyncClient, scene: Scene
) -> None:
    await client.post(scene.path, json={"kind": "ban"})
    path = f"/api/v1/users/{scene.ids['tom']}/reactivate"
    assert (await client.post(path, json={"reason": "admin_action"})).status_code == 204
    await scene.media.module.measures.sweep()
    assert scene.plex.state == scene.books.state == "open"
    found = (await client.get(scene.path)).json()
    assert found["state"] == "active" and not any(m["active"] for m in found["measures"])


async def test_a_stolen_session_neither_deletes_nor_reads_a_password(
    client: httpx.AsyncClient, scene: Scene, clock: FixedClock
) -> None:
    await client.post(scene.path, json={"kind": "ban"})
    clock.advance(timedelta(hours=1))
    for path, body in (
        (f"{scene.path}/deletion", {"name": "tom"}),
        (f"/api/v1/admin/members/{scene.ids['tom']}/services/{scene.id('books')}/password", None),
    ):
        answer = await client.post(path, json=body)
        assert answer.status_code == 403 and answer.json()["code"] == "auth.confirm_required", answer.text
    assert "delete" not in scene.plex.calls


class FakeRules:
    version = 3

    async def rules(self) -> RuleBook | None:
        return RuleBook(
            self.version,
            (
                ServerRule(1, "One account, one person", "Never lent.", ("Device Velocity",)),
                ServerRule(2, "Discretion", "", ()),
            ),
        )


async def test_a_measure_cites_the_rules_of_the_terms_as_written_that_day(
    app: FastAPI, client: httpx.AsyncClient, scene: Scene
) -> None:
    registry = scene.media.ev.full.identity.capabilities
    book = FakeRules()
    for own in registry.system_providers(RULES):  # the privacy module's: answer as if these were published
        own.provider.rules = book.rules
    if not registry.system_providers(RULES):
        registry.provide(RULES, book, instance_ref="t", owner="t")
    shown = (await client.get(scene.path)).json()
    assert shown["terms"] == 3 and [r["number"] for r in shown["rules"]] == [1, 2]
    assert shown["rules"][0]["alerts"] == ["Device Velocity"]
    body = {"kind": "warning", "rules": [2, 1], "terms": 3, "channels": ["portal", "email"]}
    answer = await client.post(scene.path, json=body)
    assert answer.status_code == 201, answer.text
    cited = [
        {"number": 1, "title": "One account, one person", "text": "Never lent."},
        {"number": 2, "title": "Discretion", "text": ""},
    ]
    assert answer.json()["measures"][0]["rules"] == cited
    _, _, said, (rules,), link = scene.letter.sent[0]
    assert rules.lines == (("1. One account, one person", "Never lent."), ("2. Discretion", ""))
    assert said is None and link == "/account"
    for wrong in ({"rules": [3], "terms": 3}, {"rules": [1], "terms": 2}, {"rules": [1]}):
        for path in (scene.path, f"{scene.path}/preview"):
            refused = await client.post(path, json={"kind": "warning", **wrong})
            assert refused.status_code == 409 and refused.json()["code"] == "media.measure_rules"
    book.version = 4  # other terms since: what was said stays
    async with member_client(app) as tom:
        await login(tom, "tom")
        (mine,) = (await tom.get("/api/v1/me/measures")).json()
        assert mine["rules"] == cited
    records = await MediaParticipant(scene.media.database).export(scene.ids["tom"])
    told = next(r for r in records if r.category == "media.measure")
    assert told.data["rules"] == ["One account, one person", "Discretion"]
