"""Issue 634 — videos in a text: sniffed by their magic bytes, checked by ffprobe, remuxed with their metadata
dropped; read in byte ranges; shown as a player by the renderer (and nothing else let through); turned into a
link in an e-mailed article."""

import shutil
import subprocess
from pathlib import Path

import pytest

from portalab.capabilities.content.render import render_markdown
from portalab.core import videos
from portalab.core.uploads import UnsafeUpload
from portalab.core.videos import clean_video, sniff_video
from portalab.modules.content.api.router import byte_range
from portalab.modules.news.newsletters import email_html

FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None
needs_ffmpeg = pytest.mark.skipif(not FFMPEG, reason="ffmpeg is not installed")
ID = "01a11a17-ee9c-7746-a508-c3d7453ffc9c"


def tool(name: str) -> str:
    return shutil.which(name) or name


def make(tmp_path: Path, name: str, *args: str) -> bytes:
    target = tmp_path / name
    subprocess.run(  # noqa: S603
        [tool("ffmpeg"), "-nostdin", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=64x48:rate=10",
         "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", *args, str(target)],
        check=True,
    )  # fmt: skip
    return target.read_bytes()


def tags(tmp_path: Path, data: bytes) -> str:
    source = tmp_path / "probe"
    source.write_bytes(data)
    return subprocess.run(  # noqa: S603
        [
            tool("ffprobe"),
            "-v",
            "error",
            "-show_entries",
            "format_tags:stream_tags",
            "-of",
            "json",
            str(source),
        ],
        capture_output=True,
        check=True,
        text=True,
    ).stdout


def test_sniff_video() -> None:
    assert sniff_video(b"\x00\x00\x00\x20ftypisom" + b"\x00" * 20) == "video/mp4"
    assert sniff_video(b"\x00\x00\x00\x20ftypmp42" + b"\x00" * 20) == "video/mp4"
    assert sniff_video(b"\x00\x00\x00\x14ftypqt  " + b"\x00" * 20) is None  # QuickTime
    assert sniff_video(b"\x00\x00\x00\x14ftyp3gp4" + b"\x00" * 20) is None
    assert sniff_video(b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm") == "video/webm"
    assert sniff_video(b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x88matroska") is None  # MKV
    assert sniff_video(b"\x89PNG\r\n\x1a\n") is None
    assert sniff_video(b"MZ\x90\x00") is None


def test_refused_before_any_tool_runs(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(UnsafeUpload) as empty:
        clean_video(b"", "a.mp4")
    assert empty.value.reason == "empty"
    with pytest.raises(UnsafeUpload) as big:
        clean_video(b"\x00\x00\x00\x20ftypisom" + b"\x00" * 64, "a.mp4", max_bytes=10)
    assert big.value.reason == "too_large"
    with pytest.raises(UnsafeUpload) as other:
        clean_video(b"#!/bin/sh\nrm -rf /\n", "a.mp4")
    assert other.value.reason == "type"
    monkeypatch.setattr(videos, "available", lambda: False)  # never stored unchecked
    with pytest.raises(UnsafeUpload) as missing:
        clean_video(b"\x00\x00\x00\x20ftypisom" + b"\x00" * 64, "a.mp4")
    assert missing.value.reason == "unavailable"


@needs_ffmpeg
def test_mp4_remuxed_without_metadata(tmp_path: Path) -> None:
    data = make(
        tmp_path, "in.mp4", "-c:v", "libx264", "-c:a", "aac",
        "-metadata", "title=Holiday", "-metadata", "location=+48.8566+002.3522/",
    )  # fmt: skip
    assert "location" in tags(tmp_path, data)
    clean = clean_video(data, "../../Holiday clip.MP4")
    assert clean.content_type == "video/mp4" and clean.filename == "Holiday clip.mp4"
    probed = tags(tmp_path, clean.data)
    assert "location" not in probed and "Holiday" not in probed
    assert clean.data.index(b"moov") < clean.data.index(b"mdat")  # +faststart: playable while it arrives


@needs_ffmpeg
def test_webm_kept(tmp_path: Path) -> None:
    data = make(tmp_path, "in.webm", "-c:v", "libvpx-vp9", "-b:v", "50k", "-c:a", "libopus")
    clean = clean_video(data, "clip.webm")
    assert clean.content_type == "video/webm" and clean.data[:4] == b"\x1a\x45\xdf\xa3"


@needs_ffmpeg
def test_unplayable_codec_and_broken_file_refused(tmp_path: Path) -> None:
    old = make(tmp_path, "old.mp4", "-c:v", "mpeg4", "-c:a", "aac")  # MPEG-4 part 2: browsers do not play it
    with pytest.raises(UnsafeUpload) as codec:
        clean_video(old, "old.mp4")
    assert codec.value.reason == "type"
    with pytest.raises(UnsafeUpload) as broken:
        clean_video(b"\x00\x00\x00\x20ftypisom" + b"\x00" * 64 + b"garbage" * 100, "x.mp4")
    assert broken.value.reason == "undecodable"


def test_byte_range() -> None:
    assert byte_range(None, 100) is None
    assert byte_range("bytes=0-", 100) == (0, 99)
    assert byte_range("bytes=10-19", 100) == (10, 19)
    assert byte_range("bytes=90-500", 100) == (90, 99)
    assert byte_range("bytes=-10", 100) == (90, 99)
    assert byte_range("bytes=-500", 100) == (0, 99)
    assert byte_range("bytes=100-", 100) is False
    assert byte_range("bytes=20-10", 100) is False
    assert byte_range("bytes=-0", 100) is False
    assert byte_range("bytes=0-1,5-6", 100) is None  # several spans: the whole file
    assert byte_range("items=0-1", 100) is None
    assert byte_range("bytes=-", 100) is None


def test_renderer_shows_a_player_and_nothing_else() -> None:
    rendered = render_markdown(f'![Xenocloud "en" vidéo](portalab-video:{ID})')
    assert rendered.assets == (ID,)
    assert (
        f'<video src="/api/v1/content/assets/{ID}" controls="" preload="metadata" playsinline="" '
        f'data-asset="{ID}" aria-label="Xenocloud &quot;en&quot; vidéo"></video>'
    ) in rendered.html
    assert "autoplay" not in rendered.html
    raw = render_markdown('<video src="https://evil.example/x.mp4" autoplay onplay="alert(1)"></video>')
    assert "<video" not in raw.html  # raw HTML stays text
    smuggled = render_markdown("![x](portalab-video:javascript:alert(1))")
    assert "javascript" not in smuggled.html and "/api/v1/content/assets/" in smuggled.html


def test_email_links_the_video_to_the_article() -> None:
    body = render_markdown(f"Hello\n\n![Le film](portalab-video:{ID})").html
    mail = email_html(
        "Title",
        body,
        "https://portal.example",
        "News",
        "unsubscribe",
        read=("Read", "https://portal.example/news/a"),
    )
    assert "<video" not in mail
    assert '<a style="color:' in mail and 'href="https://portal.example/news/a">▶ Le film</a>' in mail
    plain = email_html("Title", body, "", "News", "unsubscribe")
    assert "<video" not in plain and "▶ Le film" in plain
