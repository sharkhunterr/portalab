"""Issue 684 — Grimmory cannot disable an account: its rights go, and every library but one (it requires one);
for a ban its password is replaced too, by one nobody knows. Giving it back restores rights and libraries; the
member then needs a new password."""

import secrets
from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import PROTECTED, AccountProtected
from portalab.capabilities.results import InvalidPayload, ProviderNotFound
from portalab.connectors.http_base import safe_id

if TYPE_CHECKING:
    from portalab.connectors.grimmory import GrimmoryConnector


class GrimmoryAccess:
    def __init__(self, connector: "GrimmoryConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _user(self, account: str) -> Mapping[str, Any]:
        user = await self.connector.get_json(self.service, f"/api/v1/users/{safe_id(account)}")
        if not isinstance(user, Mapping) or not isinstance(user.get("permissions"), Mapping):
            raise InvalidPayload("unexpected Grimmory user")
        rights = user["permissions"]
        mine = str(self.service.config.get("username", "")).casefold()
        if rights.get("admin") or rights.get("isAdmin") or str(user.get("username")).casefold() == mine:
            raise AccountProtected("a Grimmory administrator")
        return user

    async def snapshot(self, account: str) -> dict[str, Any]:
        try:
            return await self._before(account)
        except AccountProtected:
            return {PROTECTED: True}

    async def _before(self, account: str) -> dict[str, Any]:
        user = await self._user(account)
        return {
            "permissions": {str(k): v for k, v in user["permissions"].items() if isinstance(v, bool)},
            "libraries": [
                int(library["id"])
                for library in user.get("assignedLibraries") or []
                if isinstance(library, Mapping) and library.get("id") is not None
            ],
        }

    async def _write(self, account: str, permissions: Mapping[str, bool], libraries: list[int]) -> None:
        user = await self._user(account)
        await self.connector.request(
            self.service,
            "PUT",
            f"/api/v1/users/{safe_id(account)}",
            json_body={
                "name": user.get("name"),
                "email": user.get("email"),
                "permissions": dict(permissions),
                "assignedLibraries": libraries,
            },
        )

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        none = {key: False for key in before.get("permissions") or {}}
        await self._write(account, none, list(before.get("libraries") or [])[:1])
        if lock:
            await self.new_password(account)
        return lock

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool:
        await self._write(account, before.get("permissions") or {}, list(before.get("libraries") or []))
        return True

    async def new_password(self, account: str) -> bytes:
        await self._user(account)
        password = secrets.token_urlsafe(15)
        await self.connector.request(
            self.service,
            "PUT",
            "/api/v1/users/change-user-password",
            json_body={"userId": int(safe_id(account)), "newPassword": password},
        )
        return password.encode()

    async def delete(self, account: str) -> bool:
        with suppress(ProviderNotFound):
            await self._user(account)
            await self.connector.request(self.service, "DELETE", f"/api/v1/users/{safe_id(account)}")
        return True
