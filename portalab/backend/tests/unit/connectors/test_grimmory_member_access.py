"""Issue 586 — Grimmory's ``media.member_access``: a member signs in as themselves (the password relayed once,
the tokens and their account given back), the access renewed with the refresh token; their position read and
written with their own token (the files still through the service's account), a token Grimmory refuses
flagged; their own sessions read with their token, only the books they read."""

import json
from uuid import UUID

import httpx
import pytest

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import MEMBER_ACCESS, READING, ReadableBook, ReadingPosition
from portalab.capabilities.results import ProviderAuthError
from portalab.connectors.grimmory import GrimmoryConnector

MEMBER = "member-tok"
NOVEL = {
    "id": 9,
    "metadata": {"title": "Roman"},
    "primaryFile": {"id": 90, "bookType": "EPUB"},
    "epubProgress": {"cfi": "epubcfi(/6/2)", "percentage": 40},
}


class _Server:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.revoked = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path, auth = request.url.path, request.headers.get("authorization")
        if path == "/api/v1/auth/login":
            body = json.loads(request.content)
            if body["username"] == "me":
                return httpx.Response(200, json={"accessToken": "svc", "expires": 3600})
            if body == {"username": "zoe", "password": "right"}:
                return httpx.Response(200, json={"accessToken": MEMBER, "refreshToken": "r1", "expires": 900})
            return httpx.Response(401, json={"message": "Invalid credentials"})
        if path == "/api/v1/auth/refresh":
            if json.loads(request.content) == {"refreshToken": "r1"}:
                return httpx.Response(200, json={"accessToken": MEMBER, "refreshToken": "r2"})
            return httpx.Response(401)
        if auth == f"Bearer {MEMBER}" and self.revoked:
            return httpx.Response(401)
        if path == "/api/v1/users/me":
            assert auth == f"Bearer {MEMBER}"
            return httpx.Response(200, json={"id": 7, "username": "zoe"})
        if path == "/api/v1/users":
            return httpx.Response(200, json=[{"id": 1, "username": "me"}, {"id": 7, "username": "zoe"}])
        if path == "/api/v1/books/9":
            mine = auth == f"Bearer {MEMBER}"
            return httpx.Response(200, json=NOVEL if mine else {**NOVEL, "epubProgress": None})
        if path == "/api/v1/books/9/content":
            assert auth == "Bearer svc"  # the file through the service's account
            return httpx.Response(200, content=b"PK", headers={"content-type": "application/epub+zip"})
        if path == "/api/v1/books/progress":
            return httpx.Response(200)
        if path == "/api/v1/books":
            assert auth == f"Bearer {MEMBER}"
            return httpx.Response(
                200,
                json=[
                    {"id": 9, "metadata": {"title": "Roman"}, "lastReadTime": "2026-12-01T10:00:00Z"},
                    {"id": 10, "metadata": {"title": "Jamais lu"}},
                ],
            )
        if path == "/api/v1/reading-sessions/book/9":
            assert auth == f"Bearer {MEMBER}"
            return httpx.Response(
                200,
                json={
                    "content": [
                        {
                            "id": 501,
                            "startTime": "2026-12-01T09:20:00Z",
                            "endTime": "2026-12-01T10:00:00Z",
                            "durationSeconds": 2400,
                            "bookType": "EPUB",
                        }
                    ]
                },
            )
        return httpx.Response(404)


@pytest.fixture
def server() -> _Server:
    return _Server()


def _provider(server: _Server, capability: str):  # type: ignore[no-untyped-def]
    http = ConnectorHttpClient("http://books.lan", transport=httpx.MockTransport(server), retries=0)
    handle = ServiceHandle(
        service_id=UUID(int=8),
        name="Grimmory",
        config={"username": "me"},
        secrets={"password": "x"},
        http=http,
    )
    return GrimmoryConnector().provider(capability, handle)


async def test_a_member_signs_in_and_renews(server: _Server) -> None:
    access = _provider(server, MEMBER_ACCESS)
    grant = await access.sign_in("zoe", "right")
    assert (grant.account, grant.username, grant.access_token, grant.refresh_token) == (
        "7",
        "zoe",
        MEMBER,
        "r1",
    )
    with pytest.raises(ProviderAuthError):
        await access.sign_in("zoe", "wrong")
    renewed = await access.refresh("r1")
    assert renewed.refresh_token == "r2"
    with pytest.raises(ProviderAuthError):
        await access.refresh("r1-old")
    assert await access.is_service_account("1") and not await access.is_service_account("7")


async def test_the_position_is_read_and_written_as_the_member(server: _Server) -> None:
    channel = _provider(server, READING).channel("7", MEMBER)
    book = await channel.book("9")
    assert {p.format: p.position for p in book.positions} == {"epub": "epubcfi(/6/2)"}
    async with channel.open("9", "90.epub") as body:
        assert body.content_type == "application/epub+zip"
    await channel.report(
        ReadableBook(external_id="9", title=""),
        ReadingPosition(format="epub", position="epubcfi(/6/8)", percent=0.5, file_ref="90.epub"),
    )
    sent = [r for r in server.requests if r.url.path == "/api/v1/books/progress"]
    assert sent and sent[-1].headers["authorization"] == f"Bearer {MEMBER}"
    assert not channel.refused

    # without their token, someone else's account: neither read nor written
    other = _provider(server, READING).channel("7")
    assert (await other.book("9")).positions == ()


async def test_a_token_grimmory_refuses_is_flagged_and_the_book_still_opens(server: _Server) -> None:
    server.revoked = True
    channel = _provider(server, READING).channel("7", MEMBER)
    book = await channel.book("9")
    assert book.positions == () and channel.refused  # through the service's account, nothing of theirs


async def test_a_members_own_sessions(server: _Server) -> None:
    access = _provider(server, MEMBER_ACCESS)
    sessions = await access.sessions(MEMBER, "7", None)
    assert [(s.external_user_id, s.title, s.watched_s) for s in sessions] == [("7", "Roman", 2400.0)]
    asked = [r.url.path for r in server.requests]
    assert "/api/v1/reading-sessions/book/10" not in asked  # a book they never read is not asked
