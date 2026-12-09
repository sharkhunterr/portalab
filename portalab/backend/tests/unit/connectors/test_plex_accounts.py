"""Issue 582 — Plex's accounts: the server lists every account that ever used it (a former friend stays);
plex.tv tells who can still use it (the users it is shared with, the owner's home users) and their e-mail;
when plex.tv does not answer, the access is unknown, never « gone »."""

from uuid import UUID

import httpx

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import unwrap
from portalab.connectors.plex import PlexConnector

ACCOUNTS = {
    "MediaContainer": {
        "Account": [
            {"id": 0, "name": ""},  # the anonymous system account
            {"id": 1, "name": "Owner"},
            {"id": 42, "name": "Béatrice"},  # shared now
            {"id": 77, "name": "Béatrice"},  # a former friend, same name
            {"id": 90, "name": "Kid"},  # a home user
        ]
    }
}


def _accounts(plex_tv_up: bool, service: int):  # type: ignore[no-untyped-def]
    def server(request: httpx.Request) -> httpx.Response:
        if request.url.host == "plex.tv":
            if not plex_tv_up:
                return httpx.Response(503)
            assert request.headers["X-Plex-Token"] == "owner"
            if request.url.path.endswith("/shared_servers"):
                xml = '<MediaContainer><SharedServer userID="42" email="bea@example.org"/></MediaContainer>'
                return httpx.Response(200, text=xml)
            return httpx.Response(200, text='<MediaContainer><User id="90"/></MediaContainer>')
        if request.url.path == "/identity":
            return httpx.Response(200, json={"MediaContainer": {"machineIdentifier": f"M{service}"}})
        if request.url.path == "/accounts":
            return httpx.Response(200, json=ACCOUNTS)
        return httpx.Response(404)

    http = ConnectorHttpClient("http://plex.lan:32400", transport=httpx.MockTransport(server), retries=0)
    handle = ServiceHandle(
        service_id=UUID(int=service), name="Plex", config={}, secrets={"token": "owner"}, http=http
    )
    return PlexConnector().provider("service.accounts", handle)


async def test_a_former_friend_is_told_apart_from_those_with_access() -> None:
    accounts = {a.external_id: a for a in unwrap(await _accounts(True, 580).list_accounts())}
    assert set(accounts) == {"1", "42", "77", "90"}
    assert accounts["1"].active and accounts["90"].active  # the owner, a home user
    assert accounts["42"].active and accounts["42"].email == "bea@example.org"
    assert accounts["77"].active is False and accounts["77"].email is None


async def test_access_unknown_when_plex_tv_does_not_answer() -> None:
    accounts = unwrap(await _accounts(False, 581).list_accounts())
    assert {a.active for a in accounts} == {None}
