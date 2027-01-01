"""Issue 684 — the server's share with a Plex account, on plex.tv (the calls Plex's own app makes;
python-plexapi documents them). Cut: the server is no longer shared with it — the Plex account itself is the
person's own. Given back: the same libraries and settings, shared again. Deleted: no longer a friend. The
owner is never touched, nor a member of their Plex Home, whose access is managed in Plex."""

from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_http import ConnectorHttpClient, ConnectorHttpError
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import PROTECTED, AccountProtected, KeepsPassword
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.connectors.http_base import safe_id
from portalab.connectors.plex.streaming import _TOKENS, OWNER, PLEX_TV, PlexChannel, plex_tv

if TYPE_CHECKING:
    from portalab.connectors.plex import PlexConnector

SETTINGS = ("allowSync", "allowCameraUpload", "allowChannels")
FILTERS = ("filterAll", "filterMovies", "filterTelevision", "filterMusic", "filterPhotos")


class PlexAccess(KeepsPassword):
    def __init__(self, connector: "PlexConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service
        self.channel = PlexChannel(connector, service, None)

    async def _send(self, method: str, path: str, body: Any = None) -> None:
        owner = self.service.secrets.get("token", "")
        client = ConnectorHttpClient(
            PLEX_TV,
            timeout_seconds=15,
            retries=0,  # a share is not made twice
            secrets={"token": owner},
            transport=getattr(self.service.http, "transport", None),
        )
        headers = {"X-Plex-Token": owner, "X-Plex-Client-Identifier": self.channel.client_id}
        try:
            answer = await client.request(
                method, path, headers=headers, **({"json": body} if body is not None else {})
            )
        except ConnectorHttpError as exc:
            raise ConnectionError(str(exc)) from exc
        if answer.status_code in (401, 403):
            raise ProviderAuthError("plex.tv rejected the server owner's token")
        if answer.status_code in (404, 410):
            raise ProviderNotFound("plex.tv has no such share")
        if answer.status_code >= 400:
            raise ConnectionError(f"plex.tv answered HTTP {answer.status_code}")

    async def _shares(self) -> str:
        return f"/api/servers/{safe_id(await self.channel._machine())}/shared_servers"

    async def _share(self, account: str) -> Any | None:
        if account == OWNER:
            raise AccountProtected("the server's owner")
        rows = await plex_tv(self.service, await self._shares(), self.channel.client_id)
        return next((row for row in rows if row.attrib.get("userID") == safe_id(account)), None)

    async def _not_at_home(self, account: str) -> None:
        home = await plex_tv(self.service, "/api/home/users", self.channel.client_id)
        if any(row.attrib.get("id") == account for row in home):
            raise AccountProtected("a member of the owner's Plex Home")

    async def snapshot(self, account: str) -> dict[str, Any]:
        try:
            return await self._before(account)
        except AccountProtected:
            return {PROTECTED: True}

    async def _before(self, account: str) -> dict[str, Any]:
        share = await self._share(account)
        await self._not_at_home(account)
        if share is None:
            raise ProviderNotFound("the server is not shared with this account")
        sections = [s for s in share if s.tag == "Section" and s.attrib.get("shared") == "1"]
        libraries = [int(s.attrib["id"]) for s in sections if s.attrib.get("id", "").isdigit()]
        if not libraries:
            raise InvalidPayload("plex.tv did not say which libraries are shared")
        kept = {k: share.attrib[k] for k in (*SETTINGS, *FILTERS) if share.attrib.get(k)}
        return {"libraries": libraries, "settings": kept}

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        share = await self._share(account)
        if share is not None:
            await self._send("DELETE", f"{await self._shares()}/{safe_id(share.attrib.get('id'))}")
        _TOKENS.pop(str(self.service.service_id), None)  # the portal plays nothing more as them
        if await self._share(account) is not None:
            raise InvalidPayload("plex.tv still shares the server with this account")
        return False

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool:
        if await self._share(account) is None:
            machine = await self.channel._machine()
            await self._send(
                "POST",
                await self._shares(),
                {
                    "server_id": machine,
                    "shared_server": {
                        "library_section_ids": list(before.get("libraries") or []),
                        "invited_id": int(safe_id(account)),
                    },
                    "sharing_settings": dict(before.get("settings") or {}),
                },
            )
        return True

    async def delete(self, account: str) -> bool:
        await self._not_at_home(account)
        await self.cut(account, {}, lock=True)
        with suppress(ProviderNotFound):
            await self._send("DELETE", f"/api/v2/sharings/{safe_id(account)}")
        return True
