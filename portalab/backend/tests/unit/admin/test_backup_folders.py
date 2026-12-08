"""Issue 569 — every folder of pictures the portal writes is sorted for the backups: saved or not (its
category), and brought back with the part of the portal it belongs to (its block). A new store of pictures
fails here until it is declared, as a new schema fails the backup's table tests."""

import re
from pathlib import Path

from portalab.modules.administration.backup.blocks import BLOCKS
from portalab.modules.administration.backup.catalog import FOLDERS

SOURCE = Path(__file__).resolve().parents[3] / "src" / "portalab"
WRITES = re.compile(r'(?:blobs\.put\(\s*"([a-z0-9-]+)"|^[A-Z_]*NAMESPACE\s*=\s*"([a-z0-9-]+)")', re.MULTILINE)


def written_namespaces() -> set[str]:
    found: set[str] = set()
    for path in SOURCE.rglob("*.py"):
        for match in WRITES.finditer(path.read_text(encoding="utf-8")):
            found.add(match.group(1) or match.group(2))
    return found


def test_every_store_of_pictures_is_sorted_for_the_backups() -> None:
    namespaces = written_namespaces()
    assert {"avatars", "media", "support", "media-extras"} <= namespaces  # the scan finds them
    undeclared = sorted(n for n in namespaces if f"blobs/{n}" not in FOLDERS)
    assert not undeclared, f"declare in backup/catalog.py FOLDERS: {undeclared}"


def test_every_saved_store_belongs_to_a_block() -> None:
    in_blocks = {folder for block in BLOCKS for folder in block.folders}
    saved = {folder for folder, category in FOLDERS.items() if category in ("data", "media")}
    loose = sorted(f for f in saved if f.startswith("blobs/") and f not in in_blocks)
    assert not loose, f"add to a block's folders in backup/blocks.py: {loose}"
