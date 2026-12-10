"""Issue 588 — the password reset's pure rules: its throttle keys never meet a sign-in key, a link's
fingerprint follows the password and the address, the request is padded to its floor, the settings are read
defensively and the e-mail's public address must be an absolute http(s) URL."""

import asyncio
import time
from datetime import timedelta
from typing import Any

import pytest
from pydantic import ValidationError

from portalab.capabilities.catalog import new_registry
from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.config import EffectiveValue
from portalab.modules.identity.api.schemas import PasswordResetConfirm, PasswordResetRequest
from portalab.modules.identity.services.password_reset import (
    PasswordResetService,
    fingerprint,
    pad,
    throttle_key_for,
)
from portalab.modules.identity.services.throttle import delay_after, throttle_key
from portalab.modules.identity.settings import PASSWORD_RESET_ENABLED, PASSWORD_RESET_MINUTES
from portalab.modules.notifications.channels.recovery import public_address


def test_throttle_keys_are_their_own() -> None:
    keys = {throttle_key_for(kind, "192.0.2.0/24") for kind in ("request", "confirm", "account")}
    assert len(keys) == 3
    assert throttle_key_for("request", None) != throttle_key_for("request", "192.0.2.0/24")
    # a login built to look like the reset's key material still lands elsewhere (sign-in keys hold a « | »)
    assert throttle_key("portalab:password-reset:request", "192.0.2.0/24") not in keys
    assert all(len(key) == 64 for key in keys)


def test_the_fingerprint_follows_the_password_and_the_address() -> None:
    base = fingerprint("$argon2id$v=19$m=8192,t=1,p=1$a$b", "chloe@example.org")
    assert base == fingerprint("$argon2id$v=19$m=8192,t=1,p=1$a$b", " Chloe@EXAMPLE.org ")
    assert base != fingerprint("$argon2id$v=19$m=8192,t=1,p=1$a$c", "chloe@example.org")  # a new password
    assert base != fingerprint("$argon2id$v=19$m=8192,t=1,p=1$a$b", "other@example.org")  # a new address
    assert "chloe" not in base


def test_stricter_allowances_for_the_reset() -> None:
    assert delay_after(2, free_attempts=3, base_delay=timedelta(minutes=5)) == timedelta(0)
    assert delay_after(3, free_attempts=3, base_delay=timedelta(minutes=5)) == timedelta(minutes=5)
    assert delay_after(4, free_attempts=3, base_delay=timedelta(minutes=5)) == timedelta(minutes=10)
    assert delay_after(40, free_attempts=3, base_delay=timedelta(minutes=5)) == timedelta(
        minutes=15
    )  # capped
    assert delay_after(5) == timedelta(seconds=2)  # the sign-in's own pace is unchanged


async def test_the_answer_waits_for_its_floor() -> None:
    started = time.monotonic()
    await pad(started, 0.15)
    assert time.monotonic() - started >= 0.15
    late = time.monotonic() - 1
    before = time.monotonic()
    await pad(late, 0.15)  # already past: no wait
    assert time.monotonic() - before < 0.05


class Reader:
    def __init__(self, values: dict[str, Any]) -> None:
        self.values = values

    async def get(self, key: str, **_: Any) -> EffectiveValue:
        if key not in self.values:
            raise KeyError(key)
        return EffectiveValue(key, self.values[key], "global")


class Ctx:
    def __init__(self, values: dict[str, Any] | None) -> None:
        self.capabilities = new_registry()
        if values is not None:
            self.capabilities.provide(CONFIG, Reader(values), instance_ref="t", owner="t")


def service(values: dict[str, Any] | None) -> PasswordResetService:
    return PasswordResetService(Ctx(values), None, None, None, None)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("values", "enabled", "minutes"),
    [
        (None, False, 30),  # no configuration at all: off
        ({}, False, 30),
        ({PASSWORD_RESET_ENABLED: True}, True, 30),
        ({PASSWORD_RESET_ENABLED: "true"}, False, 30),  # only a real « on »
        ({PASSWORD_RESET_ENABLED: True, PASSWORD_RESET_MINUTES: 1}, True, 5),
        ({PASSWORD_RESET_ENABLED: True, PASSWORD_RESET_MINUTES: 600}, True, 120),  # two hours at most
        ({PASSWORD_RESET_ENABLED: True, PASSWORD_RESET_MINUTES: True}, True, 30),
        ({PASSWORD_RESET_ENABLED: True, PASSWORD_RESET_MINUTES: 45}, True, 45),
    ],
)
async def test_settings_are_read_defensively(
    values: dict[str, Any] | None, enabled: bool, minutes: int
) -> None:
    found = await service(values).settings()
    assert (found.enabled, found.minutes) == (enabled, minutes)


async def test_without_an_e_mail_side_nothing_is_offered() -> None:
    reset = service({PASSWORD_RESET_ENABLED: True})
    assert reset.mail() is None
    assert not await reset.available()
    assert await reset.enabled_errors(True)


@pytest.mark.parametrize(
    ("portal", "expected"),
    [
        ("https://portal.example.org/", "https://portal.example.org"),
        ("http://192.168.1.10:8080", "http://192.168.1.10:8080"),
        ("", None),
        ("portal.example.org", None),
        ("/relative", None),
        ("javascript:alert(1)", None),
        ("https://portal.example.org/ evil", None),
    ],
)
def test_the_link_needs_an_absolute_public_address(portal: str, expected: str | None) -> None:
    assert public_address(portal) == expected


def test_request_bodies_are_bounded() -> None:
    with pytest.raises(ValidationError):
        PasswordResetRequest(identifier="")
    with pytest.raises(ValidationError):
        PasswordResetRequest(identifier="x" * 321)
    with pytest.raises(ValidationError):
        PasswordResetRequest.model_validate({"identifier": "chloe", "extra": 1})
    with pytest.raises(ValidationError):
        PasswordResetConfirm(token="short", password="a brand new passphrase")
    with pytest.raises(ValidationError):
        PasswordResetConfirm(token="x" * 129, password="a brand new passphrase")
    assert PasswordResetConfirm(token="x" * 43, password="p").token == "x" * 43


def test_padding_never_blocks_the_loop() -> None:
    async def both() -> float:
        started = time.monotonic()
        await asyncio.gather(pad(started, 0.1), pad(started, 0.1))
        return time.monotonic() - started

    assert asyncio.run(both()) < 0.19  # concurrent requests wait side by side
