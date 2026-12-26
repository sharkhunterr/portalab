"""Issue 669 — the Configuration page shows every setting: each one declared has one place in the page's
layout, a title and a sentence in every language; the layout names no setting which does not exist."""

import importlib
import json
import pkgutil
from collections import Counter
from pathlib import Path

import pytest

import portalab
from portalab.core.config_declaration import SettingDeclarationError, default_catalog

pytestmark = pytest.mark.unit

ROOT = Path(__file__).resolve().parents[4]
LAYOUT = json.loads((ROOT / "frontend/src/features/admin/settings/layout.json").read_text("utf-8"))


def _declared() -> set[str]:
    for module in pkgutil.walk_packages(portalab.__path__, "portalab."):
        if module.name.split(".")[-1] == "settings":
            importlib.import_module(module.name)
    return {d.key for d in default_catalog.all() if d.owner == "core" or not d.key.startswith("plugin_")}


def _placed() -> list[str]:
    keys = list(LAYOUT["state"])
    for area in LAYOUT["areas"]:
        for section in area["sections"]:
            keys += [*section.get("keys", []), *section.get("more", []), *section.get("covers", [])]
            for page in section.get("pages", []):
                keys += page.get("covers", [])
    return keys


def test_every_setting_has_one_place() -> None:
    placed = Counter(_placed())
    assert [key for key, times in placed.items() if times > 1] == []
    declared = {key for key in _declared() if not key.startswith(("demo.", "test.", "m."))}
    assert sorted(declared - set(placed)) == [], "place these settings in settings/layout.json"
    assert sorted(set(placed) - declared) == [], "these settings no longer exist"


@pytest.mark.parametrize("language", ["en", "fr"])
def test_every_setting_has_a_title_and_a_sentence(language: str) -> None:
    messages = json.loads((ROOT / f"backend/locales/{language}/admin.json").read_text("utf-8"))
    keys = [key for key in _placed() if key not in LAYOUT["state"]]
    missing = [
        f"{key}.{part}"
        for key in keys
        for part in ("label", "hint")
        if not messages.get(f"setting.{key}.{part}")
    ]
    assert missing == []
    for area in LAYOUT["areas"]:
        assert messages.get(f"config.group.{area['key']}") and messages.get(f"config.groupHint.{area['key']}")
        for section in area["sections"]:
            assert messages.get(f"config.section.{area['key']}.{section['key']}"), section["key"]
    for key, choices in LAYOUT["choices"].items():
        for choice in choices:
            assert messages.get(f"setting.{key}.choice.{choice if choice != '' else 'empty'}"), (key, choice)


def test_the_audit_copy_only_goes_to_a_log_file_or_a_server() -> None:
    _declared()
    check = default_catalog.validate
    assert check("audit.offsite.file", "/mnt/nas/audit.jsonl") == "/mnt/nas/audit.jsonl"
    assert check("audit.offsite.file", "") == ""
    assert check("audit.offsite.syslog", "logs.lan:6514") == "logs.lan:6514"
    for key, value in (
        ("audit.offsite.file", "/app/portalab/main.py"),
        ("audit.offsite.file", "audit.jsonl"),
        ("audit.offsite.file", "/mnt/x\n.log"),
        ("audit.offsite.syslog", "logs.lan"),
        ("audit.offsite.syslog", "http://logs.lan:80/x"),
    ):
        with pytest.raises(SettingDeclarationError):
            check(key, value)
