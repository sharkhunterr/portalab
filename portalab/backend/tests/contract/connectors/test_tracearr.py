"""Issue 682 — Tracearr: its alerts told with the media server's account, never with an address; its trust
scores; and the places Plex and Tautulli give, with their coordinates."""

from datetime import UTC, datetime
from typing import Any

import httpx

from portalab.capabilities.media.playing import PLAYBACK_DETAILS, PLAYED_DETAILS, Place
from portalab.capabilities.media.watch import WATCH_ALERTS
from portalab.connectors.plex import details as plex_details
from portalab.connectors.tautulli import TautulliConnector, map_history_row
from portalab.connectors.tracearr import TracearrConnector, facts_of
from tests.contract.connectors.builtin_fixtures import handle_for

OUTSIDE = "81.2.69.142"
SINCE = datetime(2026, 12, 1, tzinfo=UTC)


async def test_alerts_and_trust() -> None:
    seen: list[httpx.Request] = []
    service = handle_for("tracearr", seen=seen)
    connector = TracearrConnector()
    assert (await connector.test_connection(service)).detail == "Connected to Tracearr (Attic)."
    tool = connector.provider(WATCH_ALERTS, service)
    alerts = await tool.alerts(SINCE)
    assert [a.rule for a in alerts] == ["Too many streams", "Sharing"]  # both pages, the broken row left out
    first = alerts[0]
    assert (first.severity, first.server, first.title) == ("high", "Attic", "Inception")
    assert first.external_user_id == "1234567"
    assert [(f.field, f.actual, f.threshold) for f in first.facts] == [("concurrent_streams", "3", "2")]
    assert alerts[1].external_user_id is None and alerts[1].severity == "warning"
    asked = [r for r in seen if r.url.path.endswith("/violations")]
    assert asked[0].headers["authorization"] == "Bearer trr_pub_secret"
    assert asked[0].url.params["acknowledged"] == "false" and asked[1].url.params["cursor"] == "next"
    assert OUTSIDE not in repr(alerts) and "1234567" not in repr(alerts)
    [trust] = await tool.trust()
    assert (trust.external_user_ids, trust.score, trust.alerts) == (("1234567", "jf-guid"), 62, 2)


async def test_an_older_tracearr_and_a_wrong_key() -> None:
    from tests.contract.connectors.builtin_fixtures import TRACEARR

    routes = {k: v for k, v in TRACEARR.items() if k != "/api/v1/public/users"}
    tool = TracearrConnector().provider(WATCH_ALERTS, handle_for("tracearr", routes=routes))
    assert await tool.trust() == []
    refused = await TracearrConnector().test_connection(handle_for("tracearr", "auth_error"))
    assert refused.reachable and not refused.authenticated


def test_the_evidence_is_told_without_its_secrets() -> None:
    data = {
        "ipAddress": OUTSIDE,
        "evidence": [
            {
                "conditions": [
                    {"field": "ip_in_range", "actual": OUTSIDE},
                    {"field": "travel_speed_kmh", "actual": 2100.0, "threshold": 900, "matched": True},
                    {"field": "country", "actual": ["ES"], "matched": True},
                    {"field": "is_transcoding", "actual": True, "matched": False},
                    "broken",
                ]
            }
        ],
    }
    facts = facts_of(data)
    assert [(f.field, f.actual) for f in facts] == [("travel_speed_kmh", "2100"), ("country", "ES")]
    assert OUTSIDE not in str(facts) and facts_of(None) == ()


async def test_places_on_the_map() -> None:
    def answer(request: httpx.Request) -> Any:
        data = {"city": "Lyon", "region": "Rhône", "country": "France", "code": "FR"}
        return {
            "response": {"result": "success", "data": {**data, "latitude": "45.748", "longitude": "4.8467"}}
        }

    provider = TautulliConnector().provider(
        PLAYED_DETAILS, handle_for("tautulli", routes={"/api/v2": answer})
    )
    assert await provider.place(OUTSIDE) == Place("Lyon", "Rhône", "France", "FR", 45.7, 4.8)
    assert PLAYBACK_DETAILS and plex_details.coordinate("north", 90) is None
    assert plex_details.coordinate("91", 90) is None and plex_details.country_code("F1") is None


def test_a_play_tells_from_where() -> None:
    row = {"id": 1, "user_id": 42, "media_type": "movie", "title": "Heat", "date": 1_790_000_000}
    play = map_history_row({**row, "ip_address": OUTSIDE, "location": "wan"})
    assert play is not None and (play.network, play.address) == ("remote", OUTSIDE)
    assert OUTSIDE not in repr(play)
    home = map_history_row({**row, "ip_address": "10.0.0.2", "location": "lan"})
    assert home is not None and home.network == "local"
