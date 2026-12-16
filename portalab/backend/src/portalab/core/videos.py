"""Issue 634: a video added to a text (a news, a wiki page) — checked like an image is, never trusted.

The type comes from the **magic bytes** (``ftyp`` box: MP4; EBML header with the ``webm`` doc type: WebM);
``ffprobe`` then reads the streams with that one demuxer forced and local files only, and the file is kept
only with one known video codec (and at most known audio codecs). It is then **remuxed** — never re-encoded:
its video and audio streams copied as they are, everything else dropped (metadata such as a phone's GPS
position, chapters, subtitles, data tracks) and, for MP4, the index moved to the front so playback starts
before the whole file has arrived. Both tools run with a time limit; without them, videos are refused (never
stored unchecked)."""

import json
import shutil
import subprocess  # nosec B404 — fixed argv, no shell, inputs are files we wrote
import tempfile
from pathlib import Path

from portalab.core.uploads import CleanUpload, UnsafeUpload, sanitize_filename

VIDEO_TYPES = frozenset({"video/mp4", "video/webm"})
MAX_VIDEO_BYTES = 100 * 1024 * 1024
MAX_SECONDS = 60 * 60  # an hour: a presentation, never a film
MAX_PIXELS = 3840 * 2160
TIMEOUT = 120
# what each container may carry once kept (what browsers play)
CODECS: dict[str, tuple[frozenset[str], frozenset[str]]] = {
    "video/mp4": (frozenset({"h264", "hevc", "av1", "vp9"}), frozenset({"aac", "mp3", "opus"})),
    "video/webm": (frozenset({"vp8", "vp9", "av1"}), frozenset({"opus", "vorbis"})),
}
# the demuxer each sniffed type is read with (never ffmpeg's own guess) and the muxer it is written with
DEMUXER = {"video/mp4": "mov", "video/webm": "matroska"}
MUXER = {"video/mp4": "mp4", "video/webm": "webm"}
EXTENSION = {"video/mp4": "mp4", "video/webm": "webm"}


def sniff_video(data: bytes) -> str | None:
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        # QuickTime (« qt  ») and 3GP files are not offered to browsers as MP4
        return None if brand == b"qt  " or brand.startswith(b"3g") else "video/mp4"
    if data[:4] == b"\x1a\x45\xdf\xa3" and b"webm" in data[:64]:
        return "video/webm"
    return None


def available() -> bool:
    return shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


def _run(argv: list[str]) -> subprocess.CompletedProcess[bytes]:
    tool = shutil.which(argv[0])
    if tool is None:
        raise UnsafeUpload("unavailable")
    try:
        return subprocess.run(  # noqa: S603  # nosec B603 — fixed argv, no shell
            [tool, *argv[1:]], capture_output=True, timeout=TIMEOUT, check=False, stdin=subprocess.DEVNULL
        )
    except subprocess.TimeoutExpired as exc:
        raise UnsafeUpload("undecodable") from exc


def _probe(path: Path, kind: str) -> None:
    done = _run([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-f", DEMUXER[kind],
        "-print_format", "json", "-show_format", "-show_streams", str(path),
    ])  # fmt: skip
    if done.returncode != 0:
        raise UnsafeUpload("undecodable")
    try:
        info = json.loads(done.stdout or b"{}")
        streams = list(info.get("streams") or [])
        duration = float((info.get("format") or {}).get("duration") or 0)
    except (ValueError, TypeError, AttributeError) as exc:
        raise UnsafeUpload("undecodable") from exc
    videos = [s for s in streams if s.get("codec_type") == "video" and not _is_picture(s)]
    audios = [s for s in streams if s.get("codec_type") == "audio"]
    video_codecs, audio_codecs = CODECS[kind]
    if not videos or videos[0].get("codec_name") not in video_codecs:
        raise UnsafeUpload("type")
    if audios and audios[0].get("codec_name") not in audio_codecs:
        raise UnsafeUpload("type")
    width, height = int(videos[0].get("width") or 0), int(videos[0].get("height") or 0)
    if width <= 0 or height <= 0 or width * height > MAX_PIXELS or duration > MAX_SECONDS:
        raise UnsafeUpload("too_large")


def _is_picture(stream: dict[str, object]) -> bool:
    disposition = stream.get("disposition")
    return isinstance(disposition, dict) and bool(disposition.get("attached_pic"))


def clean_video(data: bytes, filename: str, *, max_bytes: int = MAX_VIDEO_BYTES) -> CleanUpload:
    """Validate one video and give it back remuxed (streams copied, metadata dropped)."""
    if not data:
        raise UnsafeUpload("empty")
    if len(data) > max_bytes:
        raise UnsafeUpload("too_large")
    kind = sniff_video(data)
    if kind is None:
        raise UnsafeUpload("type")
    if not available():
        raise UnsafeUpload("unavailable")
    with tempfile.TemporaryDirectory(prefix="portalab-video-") as folder:
        source, target = Path(folder) / "in", Path(folder) / f"out.{EXTENSION[kind]}"
        source.write_bytes(data)
        _probe(source, kind)
        argv = [
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
            "-protocol_whitelist", "file", "-f", DEMUXER[kind], "-i", str(source),
            "-map", "0:V:0", "-map", "0:a:0?", "-c", "copy",
            "-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn",
        ]  # fmt: skip
        if kind == "video/mp4":
            argv += ["-movflags", "+faststart"]
        done = _run([*argv, "-f", MUXER[kind], str(target)])
        if done.returncode != 0 or not target.is_file() or target.stat().st_size == 0:
            raise UnsafeUpload("undecodable")
        cleaned = target.read_bytes()
    stem = sanitize_filename(filename, "video").rsplit(".", 1)[0] or "video"
    return CleanUpload(cleaned, kind, f"{stem}.{EXTENSION[kind]}")
