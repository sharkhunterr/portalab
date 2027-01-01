"""Issue 684 — a Jellyfin account disabled through its policy, enabled again or deleted."""

from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import PROTECTED, AccountProtected, KeepsPassword
from portalab.capabilities.results import InvalidPayload, ProviderNotFound
from portalab.connectors.http_base import safe_id

if TYPE_CHECKING:
    from portalab.connectors.jellyfin import JellyfinConnector


class JellyfinAccess(KeepsPassword):
    def __init__(self, connector: "JellyfinConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _policy(self, account: str) -> dict[str, Any]:
        user = await self.connector.get_json(self.service, f"/Users/{safe_id(account)}")
        policy = user.get("Policy") if isinstance(user, Mapping) else None
        if not isinstance(policy, Mapping):
            raise InvalidPayload("unexpected Jellyfin user")
        if policy.get("IsAdministrator"):
            raise AccountProtected("a Jellyfin administrator")
        return dict(policy)

    async def _disable(self, account: str, disabled: bool) -> None:
        policy = {**await self._policy(account), "IsDisabled": disabled}  # written back whole
        path = f"/Users/{safe_id(account)}/Policy"
        await self.connector.request(self.service, "POST", path, json_body=policy)

    async def snapshot(self, account: str) -> dict[str, Any]:
        try:
            return await self._before(account)
        except AccountProtected:
            return {PROTECTED: True}

    async def _before(self, account: str) -> dict[str, Any]:
        return {"disabled": bool((await self._policy(account)).get("IsDisabled"))}

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        await self._disable(account, True)
        return False

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool:
        if not before.get("disabled"):
            await self._disable(account, False)
        return True

    async def delete(self, account: str) -> bool:
        with suppress(ProviderNotFound):
            await self._policy(account)
            await self.connector.request(self.service, "DELETE", f"/Users/{safe_id(account)}")
        return True
