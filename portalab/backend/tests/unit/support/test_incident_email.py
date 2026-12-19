"""An incident declared without e-mail is told in the portal only; with it (or opened automatically), the
members' own e-mail choice applies."""

from types import SimpleNamespace
from typing import Any
from uuid import uuid4

from portalab.modules.support.incidents.notify import IncidentNotifier
from portalab.modules.support.incidents.service import Change


class Port:
    def __init__(self) -> None:
        self.sent: list[Any] = []

    async def send(self, request: Any) -> None:
        self.sent.append(request)


def change(email: bool) -> Change:
    return Change("created", uuid4(), 7, "Playback stutters", "major", (), email=email)


async def test_the_e_mail_follows_the_declaration() -> None:
    port = Port()
    notifier = IncidentNotifier(SimpleNamespace())  # type: ignore[arg-type]
    await notifier._send(port, change(email=False))
    await notifier._send(port, change(email=True))
    assert [r.channels for r in port.sent] == [("portal",), None]


def test_an_incident_is_e_mailed_unless_said_otherwise() -> None:
    assert Change("created", uuid4(), 1, "t", "minor", ()).email is True  # automatic ones, as before
