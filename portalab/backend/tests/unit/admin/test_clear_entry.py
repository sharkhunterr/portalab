"""Issue 565 — a data folder emptied file by file, its progress told as it goes; a link inside it is removed,
never followed (what it points at stays)."""

from pathlib import Path

import pytest

from portalab.modules.administration.backup import archive


def test_a_folder_emptied_with_its_progress(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(archive, "CLEAR_REPORT_EVERY", 100)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "keep.txt").write_text("kept")
    folder = tmp_path / "data" / "blobs"
    for shelf in range(5):
        (folder / f"s{shelf}" / "deep").mkdir(parents=True)
        for n in range(49):
            (folder / f"s{shelf}" / "deep" / f"{n}.jpg").write_bytes(b"x")
    (folder / "link").symlink_to(outside, target_is_directory=True)
    reports: list[tuple[int, int]] = []

    archive.clear_entry(folder, lambda done, total: reports.append((done, total)))

    assert not folder.exists()
    assert (outside / "keep.txt").read_text() == "kept"  # the link went, not what it points at
    assert reports[0] == (0, 246) and reports[-1] == (246, 246)
    assert [done for done, _ in reports[1:-1]] == [100, 200]


def test_a_plain_file_entry(tmp_path: Path) -> None:
    entry = tmp_path / "stray.db"
    entry.write_text("x")
    archive.clear_entry(entry, lambda *_: None)
    assert not entry.exists()
