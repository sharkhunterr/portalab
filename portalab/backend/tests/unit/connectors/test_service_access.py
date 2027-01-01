"""Issue 684 — an account's access closed, given back and deleted on each service, against a fake of its API;
an administrator's account is refused before anything is written."""

import json
from typing import Any
from urllib.parse import parse_qs
from uuid import uuid4

import httpx
import pytest

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import SERVICE_ACCESS, AccountProtected
from portalab.capabilities.results import ProviderNotFound
from portalab.connectors.authentik import AuthentikConnector
from portalab.connectors.grimmory import GrimmoryConnector
from portalab.connectors.jellyfin import JellyfinConnector
from portalab.connectors.plex import PlexConnector
from portalab.connectors.romm import RommConnector
from portalab.connectors.seerr import SeerrConnector


class Fake:
    def __init__(self, answer: Any) -> None:
        self.writes: list[tuple[str, str, Any]] = []
        self.answer = answer

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body: Any = None
        if request.content:
            kind = request.headers.get("content-type", "")
            body = json.loads(request.content) if "json" in kind else parse_qs(request.content.decode())
        if request.method != "GET" and not request.url.path.endswith("/login"):
            self.writes.append((request.method, request.url.path, body))
        found = self.answer(request.method, request.url.path, body)
        if isinstance(found, httpx.Response):
            return found
        return httpx.Response(200, json=found) if found is not None else httpx.Response(404)

    def access(self, connector: Any, **config: Any) -> Any:
        http = ConnectorHttpClient("http://x.lan", transport=httpx.MockTransport(self), retries=0)
        secrets = {"token": "owner", "password": "p", "api_key": "k", "api_token": "t"}
        handle = ServiceHandle(service_id=uuid4(), name="S", config=config, secrets=secrets, http=http)
        return connector.provider(SERVICE_ACCESS, handle)


async def test_plex_unshares_then_shares_the_same_libraries_again() -> None:
    shared = {"on": True, "friend": True}

    def plex(method: str, path: str, body: Any) -> Any:
        if path == "/identity":
            return {"MediaContainer": {"machineIdentifier": "M1"}}
        if path == "/api/home/users":
            return httpx.Response(200, text='<MediaContainer><User id="90"/></MediaContainer>')
        if path == "/api/servers/M1/shared_servers" and method == "GET":
            row = (
                '<SharedServer id="555" userID="42" allowSync="1" filterMovies="">'
                '<Section id="11" key="1" shared="1"/><Section id="12" key="2" shared="0"/>'
                '<Section id="13" key="3" shared="1"/></SharedServer>'
            )
            return httpx.Response(200, text=f"<MediaContainer>{row if shared['on'] else ''}</MediaContainer>")
        if path == "/api/servers/M1/shared_servers/555" and method == "DELETE":
            shared["on"] = False
            return httpx.Response(200)
        if path == "/api/servers/M1/shared_servers" and method == "POST":
            shared["on"] = True
            return httpx.Response(200)
        if path == "/api/v2/sharings/42" and method == "DELETE":
            shared["friend"] = False
            return httpx.Response(204)
        return None

    fake = Fake(plex)
    access = fake.access(PlexConnector())
    before = await access.snapshot("42")
    assert before == {"libraries": [11, 13], "settings": {"allowSync": "1"}}
    await access.cut("42", before, lock=True)
    await access.cut("42", before, lock=True)  # again: nothing more to do
    assert [w[0] for w in fake.writes] == ["DELETE"]
    await access.restore("42", before)
    await access.restore("42", before)
    assert fake.writes[1:] == [
        (
            "POST",
            "/api/servers/M1/shared_servers",
            {
                "server_id": "M1",
                "shared_server": {"library_section_ids": [11, 13], "invited_id": 42},
                "sharing_settings": {"allowSync": "1"},
            },
        )
    ]
    await access.delete("42")
    assert shared == {"on": False, "friend": False}
    writes = len(fake.writes)
    assert await access.snapshot("1") == {"protected": True}  # the server's owner
    assert await access.snapshot("90") == {"protected": True}  # their Plex Home
    for account in ("1", "90"):
        with pytest.raises(AccountProtected):
            await access.delete(account)
    assert len(fake.writes) == writes


async def test_romm_disables_by_form_and_checks_it_held() -> None:
    user = {"id": 7, "username": "tom", "role": "viewer", "enabled": True}
    keeps = {"on": True}

    def romm(method: str, path: str, body: Any) -> Any:
        if path == "/api/users/1":
            return {"id": 1, "username": "boss", "role": "admin", "enabled": True}
        if path != "/api/users/7":
            return None
        if method == "PUT" and keeps["on"]:
            user["enabled"] = body["enabled"] == ["true"]
        return user

    fake = Fake(romm)
    access = fake.access(RommConnector(), username="boss")
    before = await access.snapshot("7")
    await access.cut("7", before, lock=True)
    assert user["enabled"] is False and fake.writes == [("PUT", "/api/users/7", {"enabled": ["false"]})]
    await access.restore("7", before)
    assert user["enabled"] is True
    keeps["on"] = False  # a RomM that answers « fine » and changes nothing is not believed
    with pytest.raises(Exception, match="did not keep"):
        await access.cut("7", before, lock=True)
    assert await access.snapshot("1") == {"protected": True}
    with pytest.raises(AccountProtected):
        await access.delete("1")
    assert await access.delete("99") is True  # gone already
    assert await access.new_password("7") == b""


async def test_grimmory_loses_rights_and_password_and_gets_its_rights_back() -> None:
    user: dict[str, Any] = {
        "id": 3,
        "username": "tom",
        "name": "Tom",
        "email": "tom@example.org",
        "permissions": {"admin": False, "canDownload": True, "canUpload": False},
        "assignedLibraries": [{"id": 5}, {"id": 6}],
    }

    def grimmory(method: str, path: str, body: Any) -> Any:
        if path == "/api/v1/auth/login":
            return {"accessToken": "x.y.z"}
        if path == "/api/v1/users/1":
            return {"id": 1, "username": "boss", "permissions": {"admin": True}}
        if path == "/api/v1/users/3":
            if method == "PUT":
                user["permissions"] = body["permissions"]
                user["assignedLibraries"] = [{"id": i} for i in body["assignedLibraries"]]
            return user
        return {} if path == "/api/v1/users/change-user-password" else None

    fake = Fake(grimmory)
    access = fake.access(GrimmoryConnector(), username="boss")
    before = await access.snapshot("3")
    assert await access.cut("3", before, lock=False) is False  # a restriction: the password stays
    assert user["permissions"] == {"admin": False, "canDownload": False, "canUpload": False}
    assert user["assignedLibraries"] == [{"id": 5}]  # Grimmory requires one
    assert await access.cut("3", before, lock=True) is True
    assert fake.writes[-1][1] == "/api/v1/users/change-user-password"
    await access.restore("3", before)
    assert user["permissions"]["canDownload"] is True and len(user["assignedLibraries"]) == 2
    given = await access.new_password("3")
    assert isinstance(given, bytes) and fake.writes[-1][2] == {"userId": 3, "newPassword": given.decode()}
    assert await access.snapshot("1") == {"protected": True}
    with pytest.raises(AccountProtected):
        await access.new_password("1")


async def test_seerr_jellyfin_and_authentik() -> None:
    state: dict[str, Any] = {"permissions": 48, "policy": {"IsDisabled": False, "Max": 3}, "active": True}

    def service(method: str, path: str, body: Any) -> Any:
        if path == "/api/v1/user/1":
            return {"id": 1, "permissions": 2}
        if path == "/api/v1/user/4":
            return {"id": 4, "permissions": state["permissions"]}
        if path == "/api/v1/user/4/settings/permissions":
            state["permissions"] = body["permissions"]
            return body
        if path == "/Users/boss":
            return {"Policy": {"IsAdministrator": True}}
        if path == "/Users/a4":
            return {"Policy": state["policy"]}
        if path == "/Users/a4/Policy":
            state["policy"] = body
            return httpx.Response(204)
        if path == "/api/v3/core/users/1/":
            return {"pk": 1, "is_superuser": True}
        if path == "/api/v3/core/users/4/":
            if method == "PATCH":
                state["active"] = body["is_active"]
            return {"pk": 4, "is_superuser": False, "is_active": state["active"]}
        return None

    fake = Fake(service)
    for connector, account, boss in (
        (SeerrConnector(), "4", "1"),
        (JellyfinConnector(), "a4", "boss"),
        (AuthentikConnector(), "4", "1"),
    ):
        access = fake.access(connector)
        before = await access.snapshot(account)
        await access.cut(account, before, lock=True)
        closed = json.loads(json.dumps(state))
        await access.restore(account, before)
        assert state == {"permissions": 48, "policy": {"IsDisabled": False, "Max": 3}, "active": True}
        assert closed != state
        assert await access.snapshot(boss) == {"protected": True}
        with pytest.raises(AccountProtected):
            await access.cut(boss, {}, lock=True)
        with pytest.raises(ProviderNotFound):
            await access.snapshot("zz")
