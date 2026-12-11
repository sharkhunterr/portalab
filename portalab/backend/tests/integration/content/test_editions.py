"""#316 — self-writing newsletter editions: built-in and own templates; a preview of a template being
written, drawn as an e-mail page (escaped, its palette, its sections in order); a draft published then
e-mailed once; members read the published editions only, framed by the portal; an edition's pictures
answer by its token alone, and only those it shows; an « edition » schedule writes and publishes one."""

from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import select

from portalab.capabilities.media import DIGEST, EDITION, DigestItem
from portalab.core.time import FixedClock
from portalab.modules.news.models import Category
from tests.integration.content.conftest import ContentHarness
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration

POSTER = "0190aaaa-0000-7000-8000-000000000001"
OTHER = "0190aaaa-0000-7000-8000-000000000002"
TMDB = "t-kqjL17yufvn9OVLyX.jpg"  # a requested title's poster, its name as the metadata provider writes it
COVER = "b-MDE5MHxfL2EuanBn"  # a requested book's cover
BACKDROP = "w-9xjZS2rlVxm8SFx8kPC3aIGCOYQ.jpg"  # issue 610: a title's backdrop, wide


class _Library:
    def __init__(self, today: date) -> None:
        self.items = [
            DigestItem(
                "Dune <3>",
                "movie",
                (today - timedelta(days=2)).isoformat(),
                "/media/a",
                object_id="0190bbbb-0000-7000-8000-00000000000a",
                picture=POSTER,
                year=2026,
                genres=("Science-fiction",),
                overview="Le désert, encore.",
                rating=8.1,
                backdrop=BACKDROP,
            ),
            DigestItem("Andor", "series", (today - timedelta(days=1)).isoformat(), "/media/b", "S02E05"),
        ]

    async def releases(self, since: date, until: date, limit: int) -> list[DigestItem]:
        return []

    async def additions(self, since: datetime, limit: int) -> list[DigestItem]:
        return self.items[:limit]

    async def upcoming(self, until: date, limit: int) -> list[DigestItem]:
        return [
            DigestItem("Andor", "series", until.isoformat(), "/media/b", "S03E01"),
            DigestItem("Mickey 17", "movie", until.isoformat(), "/media/c"),
        ]

    async def requests(self, days: int, limit: int) -> list[DigestItem]:
        return [
            DigestItem("Arcane", "series", "2026-10-30", "/media/d", "approved", picture=TMDB),
            DigestItem(
                "Assassin's Apprentice", "book", "2026-10-31", "/media/book?ref=1", "approved", picture=COVER
            ),
        ]

    async def period(self, days: int, *, top: int, tz: str = "UTC") -> dict[str, Any]:
        return {
            "totals": {"plays": 42, "seconds": 36_000.0, "members": 5, "works": 12},
            "previous": {"seconds": 30_000.0},
            "by_kind": [
                {"kind": "movie", "plays": 10, "seconds": 20_000.0},
                {"kind": "episode", "plays": 30, "seconds": 16_000.0},
            ],
            "timeline": {"unit": "day", "points": [{"date": "2026-10-30", "seconds": 7200.0}]},
            "weekdays": [0.0, 0.0, 0.0, 3600.0, 7200.0, 0.0, 0.0],
            "hours": [0.0] * 20 + [10_800.0, 0.0, 0.0, 0.0],
            "genres": [{"name": "Science-fiction", "seconds": 9000.0}],
            "top": [{"item": self.items[1], "plays": 9, "seconds": 18_000.0}],
        }

    async def picture(self, image_id: str) -> bytes | None:
        return b"\xff\xd8poster" if image_id in (POSTER, OTHER, TMDB, COVER, BACKDROP) else None


async def test_editions(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-editions", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-editions", owner="test")
    await login(client, "boss")
    await client.put(
        "/api/v1/admin/news/categories",
        json={"key": "lettre", "name": "La lettre", "newsletter": True},
    )
    async with ct.database.session() as session:
        channel = await session.scalar(select(Category).where(Category.key == "lettre"))
    assert channel is not None

    # the built-in templates, then one of the news desk's own (the built-in ones cannot change)
    listed = (await client.get("/api/v1/admin/news/newsletter-templates")).json()
    # #320: Portalab first
    assert [t["key"] for t in listed] == [
        "portalab",
        "classic",
        "midnight",
        "gazette",
        "cards",
        "cinema",
        "screen",
        "comic",
        "neon",
        "pastel",
        "ticket",
        "polaroid",
        "magazine",
    ]
    classic = listed[1]["definition"]
    assert (
        await client.put("/api/v1/admin/news/newsletter-templates/classic", json=classic)
    ).status_code == 422
    own = {
        **classic,
        "name": "Ma lettre",
        "brand": "Star <portal>",
        "palette": {**classic["palette"], "accent": "#123456"},
        "sections": [
            {"kind": "notice"},
            {"kind": "top", "layout": "list", "limit": 3},
            {"kind": "additions", "layout": "grid", "columns": 2, "media": ["movie"]},
        ],
    }
    saved = await client.put("/api/v1/admin/news/newsletter-templates/ma-lettre", json=own)
    assert saved.status_code == 200
    bad = {**own, "palette": {**own["palette"], "text": "red; background:url(x)"}}
    assert (await client.put("/api/v1/admin/news/newsletter-templates/bad", json=bad)).status_code == 422

    # a preview of the template as it is being written
    preview = await client.post(
        "/api/v1/admin/news/newsletter-editions/preview",
        json={"template_key": "ma-lettre", "definition": own, "notice": "Maintenance <samedi>", "days": 7},
    )
    assert preview.status_code == 200 and preview.json()["status"] == "preview"
    page = await client.get(f"/api/v1/admin/news/newsletter-editions/{preview.json()['id']}/page")
    assert page.status_code == 200 and "frame-ancestors 'self'" in page.headers["content-security-policy"]
    html = page.text
    assert "#123456" in html and "Star &lt;portal&gt;" in html and "Maintenance &lt;samedi&gt;" in html
    assert "Dune &lt;3&gt;" in html and "<3>" not in html and "Andor" in html  # the top, then the films
    assert html.index("Maintenance") < html.index("Andor") < html.index("Dune")
    assert "Science-fiction" in html and "8.1" in html

    # a draft, then published and e-mailed once to the channel's subscribers
    draft = (
        await client.post(
            "/api/v1/admin/news/newsletter-editions",
            json={"template_key": "classic", "category_id": str(channel.id)},
        )
    ).json()
    assert draft["status"] == "draft"
    await login(client, "rita")
    assert (await client.get("/api/v1/news/editions")).json() == []
    assert (await client.get(f"/api/v1/news/editions/{draft['id']}/page")).status_code == 404
    await login(client, "boss")
    sent = await client.post(
        f"/api/v1/admin/news/newsletter-editions/{draft['id']}/publish", json={"email": True}
    )
    assert sent.json()["status"] == "published" and sent.json()["recipients"] > 0
    again = await client.post(
        f"/api/v1/admin/news/newsletter-editions/{draft['id']}/publish", json={"email": True}
    )
    assert again.status_code == 200
    # #335: published, the letter is a news — once, however often it is published
    news = (await client.get("/api/v1/news")).json()["items"]
    assert len([n for n in news if n["title"] == sent.json()["title"]]) == 1
    # #528: its card shows the letter's own cover — its title over its posters, by its token
    [card] = [n for n in news if n["title"] == sent.json()["title"]]
    assert card["cover"]["title"] and card["cover"]["pictures"]
    assert all(f"/{POSTER}" in u or "/t-" in u or "/b-" in u for u in card["cover"]["pictures"])
    article = (await client.get(f"/api/v1/news/{card['slug']}")).json()
    assert article["cover"] == card["cover"]
    assert all(n["cover"] is None for n in news if n["id"] != card["id"])
    mails = [r for r in ct.outbox.sent if r.dedup_key == f"news.edition:{draft['id']}"]
    assert len(mails) == 1 and mails[0].email_body is not None
    mail = mails[0].email_body["html"]
    assert "<table" in mail and "Dune &lt;3&gt;" in mail

    # #317: the real e-mail without the members — a test to me alone
    tested = await client.post(f"/api/v1/admin/news/newsletter-editions/{draft['id']}/test")
    assert tested.json() == {"sent": True}
    [test] = [r for r in ct.outbox.sent if r.dedup_key.startswith(f"news.edition-test:{draft['id']}")]
    assert test.audience.ids == (people["boss"],)  # type: ignore[attr-defined]
    assert test.email_body is not None and test.email_body["subject"].startswith("[Test]")
    assert 'src="http' in test.email_body["html"]  # the pictures' whole address, for a mail client

    # the members read it in the portal; its pictures answer by its token, and only its own
    await login(client, "rita")
    assert [e["id"] for e in (await client.get("/api/v1/news/editions")).json()] == [draft["id"]]
    shown = await client.get(f"/api/v1/news/editions/{draft['id']}/page")
    assert shown.status_code == 200 and shown.headers["x-frame-options"] == "SAMEORIGIN"
    # #335: shown whole in its article, it shares the portal's origin — so never a script in it
    policy = shown.headers["content-security-policy"]
    assert "default-src 'none'" in policy and "script-src" not in policy and "allow-scripts" not in policy
    start = shown.text.index("/api/v1/newsletters/pictures/")
    address = shown.text[start : shown.text.index('"', start)]
    await client.post("/api/v1/auth/logout")
    anonymous = httpx.AsyncClient(transport=client._transport, base_url=str(client.base_url))
    picture = await anonymous.get(address)
    assert picture.status_code == 200 and picture.content.startswith(b"\xff\xd8")
    assert (await anonymous.get(address.replace(POSTER, OTHER))).status_code == 404
    assert (await anonymous.get(address.replace(address.split("/")[-2], "x" * 43))).status_code == 404

    # an « edition » schedule writes and publishes its edition
    await login(client, "boss")
    schedule = await client.post(
        "/api/v1/admin/news/newsletters",
        json={
            "name": "La lettre du vendredi",
            "category_id": str(channel.id),
            "kind": "edition",
            "template_key": "gazette",
            "cadence": "weekly",
            "weekday": 4,
            "hour": 18,
            "email": False,
        },
    )
    assert schedule.status_code == 201 and schedule.json()["template_key"] == "gazette"
    run = (await client.post(f"/api/v1/admin/news/newsletters/{schedule.json()['id']}/run")).json()
    assert run["article"] is None and run["edition"]
    editions = (await client.get("/api/v1/admin/news/newsletter-editions")).json()
    assert {e["template_key"] for e in editions} == {"classic", "gazette"}
    unknown = {**schedule.json(), "template_key": "nope"}
    for field in ("id", "last_run_at", "next_run_at", "last_article_id", "subscribers"):
        unknown.pop(field, None)
    assert (await client.post("/api/v1/admin/news/newsletters", json=unknown)).status_code == 404


async def test_an_edition_tells_the_contents_switched_on(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    """#323: the contents switched on, in their order, each in the template's manner — the films and the
    series apart, the requests with their state, the TV programme (the series' episodes airing) beside what
    comes soon (the rest); a content switched off is not there."""
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-contents", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-contents", owner="test")
    await login(client, "boss")
    offered = (await client.get("/api/v1/admin/news/newsletter-contents")).json()
    assert offered["contents"][:3] == ["notice", "stats", "top"] and "tv" in offered["defaults"]
    preview = await client.post(
        "/api/v1/admin/news/newsletter-editions/preview",
        json={"template_key": "gazette", "contents": ["movies", "requests", "tv", "upcoming"], "days": 7},
    )
    assert preview.status_code == 200
    # #337: its subtitle says what it tells — never the hours watched of a letter without its figures
    told = preview.json()["preheader"]  # (the harness speaks in keys)
    assert told == "edition.pre.new · edition.pre.requests · edition.pre.tv"  # three at most, in its order
    html = (await client.get(f"/api/v1/admin/news/newsletter-editions/{preview.json()['id']}/page")).text
    assert "Dune" in html and "Arcane" in html  # the films, the requests
    assert html.index("Dune") < html.index("Arcane") < html.index("S03E01") < html.index("Mickey 17")
    assert (
        "S02E05" not in html
    )  # the series' arrivals are switched off (Andor shows on the TV programme only)
    assert "La période en chiffres" not in html and "The period in figures" not in html  # no statistics
    bad = await client.post(
        "/api/v1/admin/news/newsletter-editions/preview",
        json={"template_key": "gazette", "contents": ["weather"]},
    )
    assert bad.status_code == 422
    # a requested title's poster and a requested book's cover answer by the edition's token, as written
    draft = await client.post(
        "/api/v1/admin/news/newsletter-editions", json={"template_key": "classic", "contents": ["requests"]}
    )
    page = (await client.get(f"/api/v1/admin/news/newsletter-editions/{draft.json()['id']}/page")).text
    for picture in (TMDB, COVER):
        start = page.index(f"/{picture}")
        address = page[page.rindex('"', 0, start) + 1 : start + len(picture) + 1]
        assert (await client.get(address)).content.startswith(b"\xff\xd8"), address


async def test_the_cinema_template_lays_titles_on_their_backdrops(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    """Issue 610: « Cinéma » lays a title on its backdrop — a picture of the edition, answering by its token
    like its posters —, a title without one as a plain card framed in its kind's colour."""
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-cinema", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-cinema", owner="test")
    await login(client, "boss")
    draft = await client.post(
        "/api/v1/admin/news/newsletter-editions",
        json={"template_key": "cinema", "contents": ["movies", "series"]},
    )
    assert draft.status_code == 201
    page = (await client.get(f"/api/v1/admin/news/newsletter-editions/{draft.json()['id']}/page")).text
    assert "Dune &lt;3&gt;" in page and "background-image:url(" in page
    assert "border-left:5px solid #c08bff" in page  # Andor, a series without a backdrop: a plain card
    start = page.index(f"/{BACKDROP}")
    address = page[page.rindex("(", 0, start) + 2 : start + len(BACKDROP) + 1]
    assert (await client.get(address)).content.startswith(b"\xff\xd8"), address
    assert (await client.get(address.replace(BACKDROP, "w-other.jpg"))).status_code == 404  # its own only


async def test_the_statistics_draw_the_charts_switched_on(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    """#324: the statistics as the charts chosen — drawn with cells (no script, no SVG), the peak named —,
    the others left out; the usual ones by default."""
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-charts", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-charts", owner="test")
    await login(client, "boss")
    offered = (await client.get("/api/v1/admin/news/newsletter-contents")).json()
    assert offered["charts"][0] == "figures" and offered["chart_defaults"] == ["figures", "activity", "kinds"]

    async def page(**ask: Any) -> str:
        made = await client.post(
            "/api/v1/admin/news/newsletter-editions/preview",
            json={"template_key": "portalab", "contents": ["stats"], "language": "fr", **ask},
        )
        assert made.status_code == 200, made.text
        return (await client.get(f"/api/v1/admin/news/newsletter-editions/{made.json()['id']}/page")).text

    chosen = await page(charts=["kinds", "hours"])
    # (the harness speaks in the words' keys)
    assert "edition.chart.kinds" in chosen and "edition.chart.hours" in chosen and "3&nbsp;h" in chosen
    assert (
        "edition.chart.activity" not in chosen and "edition.stats.plays" not in chosen
    )  # nor activity nor figures
    assert "<svg" not in chosen and "<script" not in chosen
    usual = await page()
    assert "edition.chart.activity" in usual and "edition.chart.kinds" in usual
    assert "edition.chart.hours" not in usual
    assert "▲ 20 %" in usual  # the time watched, against the previous period


async def test_an_automatic_newsletter_has_its_name_and_its_subject(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    """#325: an automatic newsletter is a self-writing edition on its cadence — its name for the news desk,
    its e-mail's subject with variables (the week, the edition's number…), its period; run, it publishes."""
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-auto", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-auto", owner="test")
    await login(client, "boss")
    await client.put(
        "/api/v1/admin/news/categories", json={"key": "hebdo", "name": "Hebdo", "newsletter": True}
    )
    async with ct.database.session() as session:
        channel = await session.scalar(select(Category).where(Category.key == "hebdo"))
    assert channel is not None
    week = clock.now().date().isocalendar().week
    made = await client.post(
        "/api/v1/admin/news/newsletters",
        json={
            "name": "Lettre du vendredi (interne)",
            "subject": "{chaîne} n°{numéro} — semaine {semaine}",
            "category_id": str(channel.id),
            "template_key": "portalab",
            "contents": ["movies"],
            "cadence": "weekly",
            "days": 14,
            "email": False,
        },
    )
    assert made.status_code == 201, made.text
    schedule = made.json()
    assert (
        schedule["kind"] == "edition"
        and schedule["days"] == 14
        and schedule["subject"].startswith("{chaîne}")
    )
    for number in (1, 2):
        run = (await client.post(f"/api/v1/admin/news/newsletters/{schedule['id']}/run")).json()
        edition = (await client.get(f"/api/v1/news/editions/{run['edition']}")).json()
        assert edition["title"] == f"Hebdo n°{number} — semaine {week}" and edition["days"] == 14


async def test_members_are_subscribed_to_each_newsletter_until_they_leave_it(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    """#326: every member receives each automatic newsletter until they leave it — one without the others,
    or all of a channel by leaving the channel; the news desk sees how many receive each one."""
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-subs", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-subs", owner="test")
    await login(client, "boss")
    await client.put(
        "/api/v1/admin/news/categories", json={"key": "club", "name": "Club", "newsletter": True}
    )
    async with ct.database.session() as session:
        channel = await session.scalar(select(Category).where(Category.key == "club"))
    assert channel is not None

    async def newsletter(name: str, cadence: str) -> str:
        made = await client.post(
            "/api/v1/admin/news/newsletters",
            json={"name": name, "category_id": str(channel.id), "cadence": cadence, "weekday": 4, "hour": 18},
        )
        assert made.status_code == 201, made.text
        return str(made.json()["id"])

    weekly, monthly = await newsletter("Hebdo", "weekly"), await newsletter("Mensuel", "monthly")
    counts = {
        s["name"]: s["subscribers"] for s in (await client.get("/api/v1/admin/news/newsletters")).json()
    }
    everyone = counts["Hebdo"]
    assert everyone and counts["Mensuel"] == everyone  # everyone, by default

    await login(client, "rita")
    mine = {s["key"]: s for s in (await client.get("/api/v1/me/newsletters")).json()}
    assert mine[f"auto:{weekly}"]["subscribed"] and mine[f"auto:{weekly}"]["kind"] == "automatic"
    assert mine[f"auto:{weekly}"]["description"]  # when it goes out (the harness speaks in keys)
    left = await client.put("/api/v1/me/newsletters", json={"changes": {f"auto:{weekly}": False}})
    assert left.status_code == 200
    mine = {s["key"]: s["subscribed"] for s in left.json()}
    assert mine[f"auto:{weekly}"] is False and mine[f"auto:{monthly}"] is True  # one left, not the other

    await login(client, "boss")
    counts = {
        s["name"]: s["subscribers"] for s in (await client.get("/api/v1/admin/news/newsletters")).json()
    }
    assert counts == {"Hebdo": everyone - 1, "Mensuel": everyone}
    run = (await client.post(f"/api/v1/admin/news/newsletters/{weekly}/run")).json()
    [mail] = [r for r in ct.outbox.sent if r.dedup_key == f"news.edition:{run['edition']}"]
    assert people["rita"] not in mail.audience.ids and people["eddie"] in mail.audience.ids  # type: ignore[attr-defined]

    await login(client, "eddie")  # leaving the channel leaves its newsletters too
    left = await client.put("/api/v1/me/newsletters", json={"changes": {"club": False}})
    assert {s["key"]: s["subscribed"] for s in left.json()}[f"auto:{monthly}"] is False


async def test_an_automatic_newsletter_is_published_in_the_news_e_mailed_or_both(
    client: httpx.AsyncClient, ct: ContentHarness, people: dict[str, UUID], clock: FixedClock
) -> None:
    """#332: published, its letter is readable in the portal and an article in its channel's news leads to
    it; e-mailed only, it is « sent » — never in the portal, no page, no article; never neither."""
    library = _Library(clock.now().date())
    capabilities = ct.ev.full.identity.capabilities
    capabilities.provide(DIGEST, library, instance_ref="test-where", owner="test")
    capabilities.provide(EDITION, library, instance_ref="test-where", owner="test")
    await login(client, "boss")
    await client.put(
        "/api/v1/admin/news/categories", json={"key": "gazette", "name": "Gazette", "newsletter": True}
    )
    async with ct.database.session() as session:
        channel = await session.scalar(select(Category).where(Category.key == "gazette"))
    assert channel is not None

    async def newsletter(name: str, *, publish: bool, email: bool) -> httpx.Response:
        return await client.post(
            "/api/v1/admin/news/newsletters",
            json={
                "name": name,
                "category_id": str(channel.id),
                "cadence": "weekly",
                "publish": publish,
                "email": email,
            },
        )

    nowhere = await newsletter("Nulle part", publish=False, email=False)
    assert nowhere.status_code == 422 and nowhere.json()["code"] == "news.newsletter_goes_nowhere"

    published = (await newsletter("Dans les actus", publish=True, email=False)).json()
    assert published["publish"] is True
    run = (await client.post(f"/api/v1/admin/news/newsletters/{published['id']}/run")).json()
    letter = (await client.get(f"/api/v1/news/editions/{run['edition']}")).json()
    news = (await client.get("/api/v1/news", params={"category": "gazette"})).json()["items"]
    [article] = [n for n in news if n["title"] == letter["title"]]
    assert article["status"] == "published"
    shown = (await client.get(f"/api/v1/news/{article['slug']}")).json()
    assert f"/news/editions/{run['edition']}" in shown["html"]  # the article leads to the letter
    assert shown["edition_id"] == run["edition"]  # #335: and shows it, as any news

    mailed = (await newsletter("Par e-mail", publish=False, email=True)).json()
    run = (await client.post(f"/api/v1/admin/news/newsletters/{mailed['id']}/run")).json()
    assert (await client.get(f"/api/v1/news/editions/{run['edition']}")).status_code == 404
    [sent] = [
        e
        for e in (await client.get("/api/v1/admin/news/newsletter-editions")).json()
        if e["id"] == run["edition"]
    ]
    assert sent["status"] == "sent" and sent["emailed_at"] is not None
    page = (await client.get(f"/api/v1/admin/news/newsletter-editions/{run['edition']}/page")).text
    assert f"/news/editions/{run['edition']}" not in page  # no « read it in the portal » link
    [mail] = [r for r in ct.outbox.sent if r.dedup_key == f"news.edition:{run['edition']}"]
    assert mail.action_url is None
    news = (await client.get("/api/v1/news", params={"category": "gazette"})).json()["items"]
    assert len(news) == 1  # no article for the letter e-mailed only

    # #334: the test of a newsletter going to the news publishes it there too — to me alone by e-mail
    before = (await client.get("/api/v1/admin/news/newsletters")).json()
    tested = (await client.post(f"/api/v1/admin/news/newsletters/{published['id']}/test")).json()
    assert tested["sent"] is True and tested["article"] is not None
    letter = (await client.get(f"/api/v1/news/editions/{tested['edition']}")).json()
    news = (await client.get("/api/v1/news", params={"category": "gazette"})).json()["items"]
    assert len([n for n in news if n["title"] == letter["title"]]) == 2  # the run's, the test's
    assert [r for r in ct.outbox.sent if r.dedup_key.startswith(f"news.edition-test:{tested['edition']}")]
    assert not [r for r in ct.outbox.sent if r.dedup_key == f"news.edition:{tested['edition']}"]
    after = (await client.get("/api/v1/admin/news/newsletters")).json()
    assert [s["next_run_at"] for s in after] == [s["next_run_at"] for s in before]  # its next run stays

    # issue 605: the letter and the article announcing it are deleted together
    letters = {e["id"]: e for e in (await client.get("/api/v1/admin/news/newsletter-editions")).json()}
    assert letters[tested["edition"]]["announced"] is True
    assert letters[run["edition"]]["announced"] is False  # e-mailed only: no article
    [first, second] = [n for n in news if n["title"] == letter["title"]]
    editor = (await client.get(f"/api/v1/admin/news/articles/{first['id']}")).json()
    assert editor["edition_id"] is not None
    gone = await client.delete(f"/api/v1/admin/news/newsletter-editions/{editor['edition_id']}")
    assert gone.status_code == 204  # the letter deleted: its article leaves the news, no dead link
    titles = [
        n["id"] for n in (await client.get("/api/v1/news", params={"category": "gazette"})).json()["items"]
    ]
    assert first["id"] not in titles
    # the article deleted « with its letter »: archived first, confirmed, the letter goes too
    await client.post(f"/api/v1/admin/news/articles/{second['id']}/lifecycle/archive")
    letter_of = (await client.get(f"/api/v1/admin/news/articles/{second['id']}")).json()["edition_id"]
    asked = await client.post(
        f"/api/v1/admin/news/articles/{second['id']}/delete", json={"with_letter": True}
    )
    token = asked.json()["confirmation"]
    wrong = await client.post(
        f"/api/v1/admin/news/articles/{second['id']}/delete", json={"confirmation": token}
    )
    assert wrong.status_code == 403  # confirmed for « with its letter »: not for the article alone
    asked = await client.post(
        f"/api/v1/admin/news/articles/{second['id']}/delete", json={"with_letter": True}
    )
    done = await client.post(
        f"/api/v1/admin/news/articles/{second['id']}/delete",
        json={"confirmation": asked.json()["confirmation"], "with_letter": True},
    )
    assert done.status_code == 204
    letters = {e["id"] for e in (await client.get("/api/v1/admin/news/newsletter-editions")).json()}
    assert letter_of not in letters and run["edition"] in letters

    # e-mailed only, the test stays out of the portal
    tested = (await client.post(f"/api/v1/admin/news/newsletters/{mailed['id']}/test")).json()
    assert tested["sent"] is True and tested["article"] is None
    assert (await client.get(f"/api/v1/news/editions/{tested['edition']}")).status_code == 404
