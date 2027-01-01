"""Issue 684 — a RomM account disabled (its sessions end at once), enabled again or deleted."""

from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_http import ConnectorHttpError
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import PROTECTED, AccountProtected, KeepsPassword
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.connectors.http_base import safe_id

if TYPE_CHECKING:
    from portalab.connectors.romm import RommConnector


class RommAccess(KeepsPassword):
    def __init__(self, connector: "RommConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _user(self, account: str) -> Mapping[str, Any]:
        user = await self.connector.get_json(self.service, f"/api/users/{safe_id(account)}")
        if not isinstance(user, Mapping) or user.get("id") is None:
            raise InvalidPayload("unexpected RomM user")
        mine = str(self.service.config.get("username", "")).casefold()
        if str(user.get("role")).casefold() == "admin" or str(user.get("username")).casefold() == mine:
            raise AccountProtected("a RomM administrator")
        return user

    async def snapshot(self, account: str) -> dict[str, Any]:
        try:
            return await self._before(account)
        except AccountProtected:
            return {PROTECTED: True}

    async def _before(self, account: str) -> dict[str, Any]:
        return {"enabled": bool((await self._user(account)).get("enabled", True))}

    async def _enable(self, account: str, enabled: bool) -> None:
        await self._user(account)
        try:  # RomM takes a form here, not JSON
            answer = await self.connector._http(self.service).request(
                "PUT",
                f"/api/users/{safe_id(account)}",
                headers={"Accept": "application/json", **self.connector.auth_headers(self.service)},
                data={"enabled": "true" if enabled else "false"},
            )
        except ConnectorHttpError as exc:
            raise ConnectionError(str(exc)) from exc
        if answer.status_code in (401, 403):
            raise ProviderAuthError("RomM refused to change this account")
        if answer.status_code >= 400:
            raise ConnectionError(f"the service answered HTTP {answer.status_code}")
        if bool((await self._user(account)).get("enabled")) is not enabled:
            raise InvalidPayload("RomM did not keep the change")

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        await self._enable(account, False)
        return False

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool:
        if before.get("enabled", True):
            await self._enable(account, True)
        return True

    async def delete(self, account: str) -> bool:
        with suppress(ProviderNotFound):
            await self._user(account)
            await self.connector.request(self.service, "DELETE", f"/api/users/{safe_id(account)}")
        return True
