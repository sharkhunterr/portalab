"""Fake media providers and capability conformance kits (spec 024 T004, 001 rule).

A connector proves it implements the media capabilities with::

    class TestPlexPlayback(PlaybackContractKit):
        async def make_provider(self) -> MediaPlayback: ...      # bound to a test service
        async def start_session(self, provider) -> None: ...      # make the source report one session

    class TestPlexLibrary(LibraryRecordKit):
        async def records(self) -> list[SourceRecord]: ...       # what ``sync`` yields for a sample library

The fakes below are what Media's own tests use; they simulate outages, timeouts and verification.
"""

import asyncio
import base64
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from portalab.capabilities.connector_sdk import SourceRecord
from portalab.capabilities.media import (
    REQUEST_STATES,
    AudioChapter,
    AudioItem,
    AudioPosition,
    BookFormat,
    LibraryPayload,
    LibrarySitting,
    MediaExtras,
    MediaPlayback,
    MemberGrant,
    PlayableItem,
    ReadableBook,
    ReadingPosition,
    RequestPayload,
    RequestService,
    ResumePoint,
    SourceActivity,
    SourceHistoryItem,
    SourcePlayback,
    SourceRequest,
    StreamBody,
    StreamMarker,
    StreamOptions,
    StreamStart,
    StreamTrack,
    StreamVersion,
    SubtitleCue,
)
from portalab.capabilities.results import ProviderAuthError, ProviderNotFound

PNG_1PX = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
    b"\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0\x00\x00\x03\x01\x01\x00\xc9\xfe\x92\xef\x00\x00\x00\x00IEND"
    b"\xaeB`\x82"
)


@dataclass
class FakeLibrary:
    """``media.library`` provider: serves images by opaque ref (records come through the sink)."""

    images: dict[str, bytes] = field(default_factory=dict)
    down: bool = False
    fetched: list[str] = field(default_factory=list)

    async def fetch_image(self, ref: str) -> bytes:
        if self.down:
            raise ConnectionError("fake library unreachable")
        self.fetched.append(ref)
        if ref not in self.images:
            raise LookupError(ref)
        return self.images[ref]


@dataclass
class FakePlayback:
    sessions: dict[str, SourcePlayback] = field(default_factory=dict)
    history: list[SourceHistoryItem] = field(default_factory=list)
    down: bool = False
    hang: bool = False
    codes: dict[str, str] = field(default_factory=dict)  # external user → verification code

    def play(self, key: str, **values: Any) -> None:
        current = self.sessions.get(key)
        base: dict[str, Any] = (
            {
                "session_key": key,
                "state": current.state,
                "kind": current.kind,
                "title": current.title,
                "external_user_id": current.external_user_id,
                "item_external_id": current.item_external_id,
                "ids": dict(current.ids),
                "position_s": current.position_s,
                "duration_s": current.duration_s,
                "device": current.device,
            }
            if current
            else {"session_key": key, "state": "playing", "kind": "movie", "title": "?"}
        )
        base.update(values)
        self.sessions[key] = SourcePlayback(**base)

    def stop(self, key: str) -> None:
        self.sessions.pop(key, None)

    async def _answer(self) -> None:
        if self.hang:
            await asyncio.sleep(3600)
        if self.down:
            raise ConnectionError("fake playback source unreachable")

    async def now_playing(self) -> Sequence[SourcePlayback]:
        await self._answer()
        return list(self.sessions.values())

    async def recent_history(self, since: datetime) -> Sequence[SourceHistoryItem]:
        await self._answer()
        return [item for item in self.history if item.occurred_at >= since]

    async def verify_user(self, external_user_id: str, proof: str) -> bool:
        await self._answer()
        return self.codes.get(external_user_id) == proof


@dataclass
class FakeControl:
    """#671: stops the sessions of a ``FakePlayback``; ``allowed`` False: the server refuses."""

    playback: FakePlayback
    allowed: bool = True
    reasons: list[str] = field(default_factory=list)

    async def stop(self, session_key: str, reason: str) -> bool:
        if session_key not in self.playback.sessions:
            raise ProviderNotFound("this play is over")
        if not self.allowed:
            return False
        self.reasons.append(reason)
        self.playback.stop(session_key)
        return True


@dataclass
class FakeRequests:
    submitted: list[dict[str, Any]] = field(default_factory=list)
    states: dict[str, str] = field(default_factory=dict)
    down: bool = False
    initial_state: str = "pending"

    async def submit(
        self, ids: Mapping[str, str], kind: str, title: str, requester: str | None, **options: Any
    ) -> SourceRequest:
        if self.down:
            raise ConnectionError("fake request service unreachable")
        external = f"req-{len(self.submitted) + 1}"
        self.submitted.append(
            {"ids": dict(ids), "kind": kind, "title": title, "requester": requester, **options}
        )
        self.states[external] = self.initial_state
        return SourceRequest(external, self.initial_state, f"source:{self.initial_state}")  # type: ignore[arg-type]

    async def status(self, external_request_id: str) -> SourceRequest:
        if self.down:
            raise ConnectionError("fake request service unreachable")
        state = self.states[external_request_id]
        return SourceRequest(external_request_id, state, f"source:{state}")  # type: ignore[arg-type]

    async def cancel(self, external_request_id: str) -> None:
        self.states[external_request_id] = "cancelled"

    async def decide(self, external_request_id: str, approve: bool) -> SourceRequest:
        """#4: an administrator's decision taken from the portal."""
        if self.down:
            raise ConnectionError("fake request service unreachable")
        state = "approved" if approve else "declined"
        self.states[external_request_id] = state
        return SourceRequest(external_request_id, state, f"source:{state}")  # type: ignore[arg-type]


def library_record(
    external_id: str,
    *,
    kind: str = "movie",
    at: datetime | None = None,
    removed: bool = False,
    **payload: Any,
) -> SourceRecord:
    return SourceRecord(
        source_system="fake",
        external_id=external_id,
        kind=kind,
        payload=payload,
        observed_at=at or datetime(2026, 1, 1, tzinfo=UTC),
        removed=removed,
    )


# --- conformance kits ---------------------------------------------------------------------------------------
class LibraryRecordKit:
    """Records a ``media.library`` connector yields: valid payloads, strong ids, no secrets in refs."""

    async def records(self) -> list[SourceRecord]:
        raise NotImplementedError

    async def test_payloads_validate(self) -> None:
        records = await self.records()
        assert records, "the kit needs at least one record"
        for record in records:
            if not record.removed:
                LibraryPayload.model_validate(dict(record.payload))

    async def test_no_credentials_in_payloads(self) -> None:
        for record in await self.records():
            text = repr(dict(record.payload)).lower()
            assert "token=" not in text and "api_key" not in text and "x-plex-token" not in text

    async def test_external_ids_are_unique(self) -> None:
        ids = [r.external_id for r in await self.records()]
        assert len(ids) == len(set(ids))


class PlaybackContractKit:
    async def make_provider(self) -> MediaPlayback:
        raise NotImplementedError

    async def start_session(self, provider: Any) -> None:
        raise NotImplementedError

    async def test_reports_normalized_sessions(self) -> None:
        provider = await self.make_provider()
        await self.start_session(provider)
        sessions = list(await provider.now_playing())
        assert sessions
        for session in sessions:
            assert isinstance(session, SourcePlayback)
            assert session.state in ("playing", "paused", "buffering", "stopped")
            assert session.position_s >= 0 and session.session_key

    async def test_history_is_typed(self) -> None:
        provider = await self.make_provider()
        for item in await provider.recent_history(datetime(2000, 1, 1, tzinfo=UTC)):
            assert isinstance(item, SourceHistoryItem) and item.occurred_at.tzinfo is not None


class RequestServiceContractKit:
    async def make_provider(self) -> RequestService:
        raise NotImplementedError

    async def test_submit_then_status(self) -> None:
        provider = await self.make_provider()
        answer = await provider.submit({"tmdb": "603"}, "movie", "The Matrix", None)
        assert answer.state in REQUEST_STATES and answer.external_request_id
        again = await provider.status(answer.external_request_id)
        assert again.external_request_id == answer.external_request_id and again.state in REQUEST_STATES

    async def test_request_records_validate(self) -> None:
        RequestPayload.model_validate({"title": "x", "kind": "movie", "state": "pending"})


# --- issue 465: a title's videos and extra pictures --------------------------------------------------------
# a 64 by 36 red PNG (the test kit draws no picture itself: only the image service may decode or make one)
TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAkCAIAAAC2bqvFAAAAOklEQVR42u3PAQ0AAAQAMKTRP4VYWthsf4PndMdnFc8JCAgI"
    "CAgICAgICAgICAgICAgICAgICAgIXFub8wFgNFNK6gAAAABJRU5ErkJggg=="
)


@dataclass
class FakeExtras:
    """``media.extras``: tells ``told`` of every title — of only the one it holds when ``held_only`` (its
    item given) —, fails when ``fails``; every picture a small PNG (``bad`` refs: not a picture). Records
    every call as ``(kind, ids, external_id, language)``."""

    told: MediaExtras = field(default_factory=MediaExtras)
    held_only: bool = False
    fails: bool = False
    calls: list[tuple[str, dict[str, str], str | None, str]] = field(default_factory=list)
    pictures: list[tuple[str, bool]] = field(default_factory=list)

    async def extras(
        self, kind: str, ids: Mapping[str, str], external_id: str | None, language: str
    ) -> MediaExtras:
        self.calls.append((kind, dict(ids), external_id, language))
        if self.fails:
            raise ConnectionError("down")
        if self.held_only and not external_id:
            return MediaExtras()
        return self.told

    async def extra_image(self, ref: str, preview: bool = False) -> bytes:
        self.pictures.append((ref, preview))
        return b"not a picture" if ref.startswith("bad") else TINY_PNG


@dataclass
class FakeExtraFiles:
    """``media.extra_files`` (issue 667): every extra a ten-byte file, given by parts. Keeps the calls."""

    calls: list[tuple[str, str | None]] = field(default_factory=list)

    @asynccontextmanager
    async def extra_file(self, ref: str, byte_range: str | None) -> AsyncIterator[StreamBody]:
        self.calls.append((ref, byte_range))

        async def chunks() -> AsyncIterator[bytes]:
            yield b"0123" if byte_range else b"0123456789"

        yield StreamBody(
            status=206 if byte_range else 200,
            content_type="video/mp4",
            length=4 if byte_range else 10,
            chunks=chunks(),
            content_range="bytes 0-3/10" if byte_range else None,
        )


# --- 027 (#2): the portal's player ----------------------------------------------------------------------
@dataclass
class FakeStreaming:
    """``media.streaming``: one film (``m1``) with a text and an image subtitle — and (issue 466) another film
    (``m2``), an episode (``e2``) of the series ``s1`` and a clip (``c1``, an extra); account ``denied`` has
    no access. Records every call as ``(account, operation, details)``."""

    calls: list[tuple[str | None, str, Any]] = field(default_factory=list)
    resume: list[ResumePoint] = field(default_factory=list)
    cues: list[SubtitleCue] = field(
        default_factory=lambda: [SubtitleCue(1.0, 2.5, "Hello"), SubtitleCue(300.0, 302.0, "Later")]
    )
    markers: tuple[StreamMarker, ...] = ()  # #101: the film's intro and credits markers

    def channel(self, external_user_id: str | None) -> "FakeChannel":
        return FakeChannel(self, external_user_id)


class FakeChannel:
    def __init__(self, owner: FakeStreaming, account: str | None) -> None:
        self.owner, self.account = owner, account

    def _check(self, external_id: str) -> None:
        if self.account == "denied":
            raise ProviderAuthError("no access")
        if external_id not in ("m1", "m2", "e2", "c1", "s1"):
            raise ProviderNotFound("no such item")

    async def playable(self, external_id: str) -> PlayableItem:
        self._check(external_id)
        self.owner.calls.append((self.account, "playable", external_id))
        version = StreamVersion(
            index=0,
            label="1080p · H.264",
            resolution="1080p",
            audio=(StreamTrack("a1", "audio", "English", language="en", selected=True),),
            subtitles=(
                StreamTrack("s1", "subtitle", "Français", language="fr"),
                StreamTrack("s2", "subtitle", "PGS", codec="pgs", text=False),
            ),
        )
        if external_id == "s1":  # a series plays its next episode
            external_id = "e2"
        kinds = {"e2": "episode", "c1": "clip"}
        return PlayableItem(
            external_id=external_id,
            kind=kinds.get(external_id, "movie"),
            series_id="s1" if external_id == "e2" else None,
            title="Film",
            duration_s=6000.0,
            resume_s=60.0,
            versions=(version,),
            markers=self.owner.markers,
        )

    async def start(self, external_id: str, options: StreamOptions, session: str) -> StreamStart:
        self._check(external_id)
        self.owner.calls.append((self.account, "start", options))
        burn = options.subtitle == "s2" or (options.subtitle is not None and options.burn)
        return StreamStart(
            session=session,
            playlist=f"session/{session}/base/index.m3u8",
            video="copy",
            audio="transcode",
            subtitles="burn" if burn else ("text" if options.subtitle else "none"),
        )

    @asynccontextmanager
    async def open(self, session: str, path: str) -> AsyncIterator[StreamBody]:
        if not path.startswith(f"session/{session}/base/"):
            raise ProviderNotFound("no such part")
        self.owner.calls.append((self.account, "open", path))
        data = b"#EXTM3U\n#EXTINF:10,\n00000.ts\n" if path.endswith(".m3u8") else b"\x47" * 1880

        async def chunks() -> AsyncIterator[bytes]:
            yield data[: len(data) // 2]
            yield data[len(data) // 2 :]

        kind = "application/vnd.apple.mpegurl" if path.endswith(".m3u8") else "video/mp2t"
        yield StreamBody(status=200, content_type=kind, length=len(data), chunks=chunks())

    @asynccontextmanager
    async def subtitles(
        self, external_id: str, options: StreamOptions, session: str
    ) -> AsyncIterator[AsyncIterator[SubtitleCue]]:
        self.owner.calls.append((self.account, "subtitles", options.subtitle))

        async def cues() -> AsyncIterator[SubtitleCue]:
            for cue in self.owner.cues:
                yield cue
            await asyncio.sleep(3600)  # the feed stays open, as the service's does

        yield cues()

    async def report(
        self, external_id: str, session: str, state: str, position_s: float, duration_s: float | None
    ) -> None:
        self.owner.calls.append((self.account, "report", (state, position_s, duration_s)))

    async def stop(self, session: str) -> None:
        self.owner.calls.append((self.account, "stop", session))

    async def continuing(self, limit: int) -> list[ResumePoint]:
        if self.account == "denied":
            raise ProviderAuthError("no access")
        self.owner.calls.append((self.account, "continuing", limit))
        return list(self.owner.resume)[:limit]

    async def reset(self, external_id: str) -> None:
        self._check(external_id)
        self.owner.calls.append((self.account, "reset", external_id))

    async def image(self, ref: str, at_s: float | None = None) -> bytes:
        if ref != "chapter:1:2":
            raise ProviderNotFound("no such picture")
        self.owner.calls.append((self.account, "image", ref))
        return PNG_1PX


# --- #20, #21: listening and reading -------------------------------------------------------------------
REVOKED = "revoked"  # 586: the fake member token the library refuses
AUDIO_BYTES = bytes(range(256)) * 4  # a 1 KiB « audio file »


@dataclass
class FakeAudio:
    """``media.audio``: one audiobook (``a1``, 1 hour, two chapters); the account ``owner`` is the one the
    service keeps progress for (it stopped at 600 s). Records ``(account, operation, details)``."""

    calls: list[tuple[str | None, str, Any]] = field(default_factory=list)

    def channel(self, external_user_id: str | None, token: str | None = None) -> "FakeAudioChannel":
        return FakeAudioChannel(self, external_user_id, token)


class FakeAudioChannel:
    """586: with a member's ``token`` the channel is theirs (``refused`` when the token is ``revoked``)."""

    def __init__(self, owner: FakeAudio, account: str | None, token: str | None = None) -> None:
        self.owner, self.account, self.token = owner, account, token
        self.refused = token == REVOKED
        if token and not self.refused:
            self.account = "owner"  # their own access: the service keeps their position
        self.owner.calls.append((self.account, "channel", token))

    async def own(self) -> bool:
        return self.account == "owner"

    async def item(self, external_id: str) -> AudioItem:
        if external_id != "a1":
            raise ProviderNotFound("no such audiobook")
        self.owner.calls.append((self.account, "item", external_id))
        return AudioItem(
            external_id="a1",
            kind="audiobook",
            title="The Book",
            author="An Author",
            duration_s=3600.0,
            chapters=(AudioChapter(0, "One", 0.0, 1800.0), AudioChapter(1, "Two", 1800.0, 3600.0)),
            position=(
                AudioPosition(600.0, None, 600 / 3600, datetime(2026, 1, 1, tzinfo=UTC))
                if self.account == "owner"
                else None
            ),
            file_ref="f1",
        )

    @asynccontextmanager
    async def open(
        self, external_id: str, track: int | None, byte_range: str | None
    ) -> AsyncIterator[StreamBody]:
        self.owner.calls.append((self.account, "open", (track, byte_range)))
        data, status, span = AUDIO_BYTES, 200, None
        if byte_range and byte_range.startswith("bytes="):
            start_text, _, end_text = byte_range[6:].partition("-")
            start = int(start_text or 0)
            end = int(end_text) if end_text else len(AUDIO_BYTES) - 1
            data, status = AUDIO_BYTES[start : end + 1], 206
            span = f"bytes {start}-{end}/{len(AUDIO_BYTES)}"

        async def chunks() -> AsyncIterator[bytes]:
            yield data

        yield StreamBody(status, "audio/mpeg", len(data), chunks(), span)

    async def report(self, item: AudioItem, position: AudioPosition) -> None:
        if self.account == "owner":
            self.owner.calls.append((self.account, "report", (item.file_ref, position.position_s)))

    async def record(self, external_id: str, sitting: LibrarySitting) -> bool:
        """Issue 626: kept as ``owner``'s sessions only."""
        if self.account != "owner":
            return False
        self.owner.calls.append((self.account, "record", (external_id, sitting)))
        return True


@dataclass
class FakeReading:
    """``media.reading``: one book (``b1``) in EPUB and in a comic book archive (three pages); ``owner``
    stopped at a CFI in the EPUB."""

    calls: list[tuple[str | None, str, Any]] = field(default_factory=list)

    def channel(self, external_user_id: str | None, token: str | None = None) -> "FakeReadingChannel":
        return FakeReadingChannel(self, external_user_id, token)


class FakeReadingChannel:
    """586: as :class:`FakeAudioChannel` for reading."""

    def __init__(self, owner: FakeReading, account: str | None, token: str | None = None) -> None:
        self.owner, self.account, self.token = owner, account, token
        self.refused = token == REVOKED
        if token and not self.refused:
            self.account = "owner"
        self.owner.calls.append((self.account, "channel", token))

    async def own(self) -> bool:
        return self.account == "owner"

    async def book(self, external_id: str) -> ReadableBook:
        if external_id != "b1":
            raise ProviderNotFound("no such book")
        return ReadableBook(
            external_id="b1",
            title="A Novel",
            author="A Writer",
            formats=(BookFormat("11.epub", "epub", 2048), BookFormat("12.cbx", "cbx", 4096)),
            positions=(
                (ReadingPosition("epub", "epubcfi(/6/4!/4/2)", 0.25, at=datetime(2026, 1, 1, tzinfo=UTC)),)
                if self.account == "owner"
                else ()
            ),
        )

    @asynccontextmanager
    async def open(self, external_id: str, file_ref: str) -> AsyncIterator[StreamBody]:
        self.owner.calls.append((self.account, "open", file_ref))

        async def chunks() -> AsyncIterator[bytes]:
            yield b"PK\x03\x04 an epub"

        yield StreamBody(200, "application/epub+zip", None, chunks())

    async def pages(self, external_id: str, file_ref: str) -> list[int]:
        return [1, 2, 3]

    @asynccontextmanager
    async def page(self, external_id: str, file_ref: str, number: int) -> AsyncIterator[StreamBody]:
        if number not in (1, 2, 3):
            raise ProviderNotFound("no such page")

        async def chunks() -> AsyncIterator[bytes]:
            yield PNG_1PX

        yield StreamBody(200, "image/png", len(PNG_1PX), chunks())

    async def report(self, book: ReadableBook, position: ReadingPosition) -> None:
        if self.account == "owner":
            self.owner.calls.append((self.account, "report", (position.format, position.position)))

    async def record(self, external_id: str, sitting: LibrarySitting) -> bool:
        """Issue 626: kept as ``owner``'s sessions only."""
        if self.account != "owner":
            return False
        self.owner.calls.append((self.account, "record", (external_id, sitting)))
        return True


# --- issue 586: a member's own access to a library ---------------------------------------------------------
@dataclass
class FakeMemberAccess:
    """``media.member_access``: ``users`` maps a username to ``(password, account id)``; the service's own
    account is ``service_account``. Access tokens last ``lifetime``; ``refresh`` rotates the refresh token
    (an old one is refused, like Grimmory's); ``sessions_of`` maps an account to its sessions."""

    users: dict[str, tuple[str, str]] = field(default_factory=dict)
    service_account: str = "owner"
    lifetime: timedelta = timedelta(hours=1)
    sessions_of: dict[str, list[SourceActivity]] = field(default_factory=dict)
    calls: list[tuple[str, Any]] = field(default_factory=list)
    _refresh: dict[str, str] = field(default_factory=dict)  # live refresh token -> account
    _seq: int = 0

    def _grant(self, account: str, username: str | None) -> MemberGrant:
        self._seq += 1
        refresh = f"refresh-{account}-{self._seq}"
        self._refresh = {k: v for k, v in self._refresh.items() if v != account}
        self._refresh[refresh] = account
        return MemberGrant(
            account=account,
            username=username,
            access_token=f"access-{account}-{self._seq}",
            access_expires_at=datetime.now(UTC) + self.lifetime,
            refresh_token=refresh,
        )

    async def sign_in(self, username: str, password: str) -> MemberGrant:
        self.calls.append(("sign_in", username))
        known = self.users.get(username)
        if known is None or known[0] != password:
            raise ProviderAuthError("refused")
        return self._grant(known[1], username)

    async def refresh(self, refresh_token: str) -> MemberGrant:
        self.calls.append(("refresh", refresh_token))
        account = self._refresh.get(refresh_token)
        if account is None:
            raise ProviderAuthError("refused")
        return self._grant(account, None)

    async def is_service_account(self, account: str) -> bool:
        return account == self.service_account

    async def sessions(self, access_token: str, account: str, since: datetime | None) -> list[SourceActivity]:
        self.calls.append(("sessions", (account, since)))
        if not access_token.startswith(f"access-{account}-"):
            raise ProviderAuthError("not this account's token")
        return [s for s in self.sessions_of.get(account, []) if since is None or s.started_at >= since]
