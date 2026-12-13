"""#619 — Seerr's issues: the problems changed since a moment are read (the latest change first, paged, the
older ones left), a problem is reported on the title Seerr knows (its own media id), as the member's own
account; an account Seerr will not let report is replaced by the portal's key, the message signed with the
member's name; messages and resolutions go to the right issue."""

import json
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import httpx

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.connectors.seerr import SeerrConnector, map_issue


def _issue(
    number: int, updated: str, *, status: int = 1, media: Any = None, comments: int = 1
) -> dict[str, Any]:
    return {
        "id": number,
        "issueType": 3,
        "status": status,
        "problemSeason": 2,
        "problemEpisode": 5,
        "media": media if media is not None else {"mediaType": "tv", "tmdbId": 1399, "tvdbId": 121361},
        "createdBy": {"id": 7, "displayName": "Alex"},
        "comments": [
            {
                "id": 100 + number * 10 + i,
                "user": {"id": 7, "displayName": "Alex"},
                "message": f"m{i}",
                "createdAt": updated,
            }
            for i in range(comments)
        ],
        "createdAt": "2026-12-01T10:00:00.000Z",
        "updatedAt": updated,
    }


class Seerr:
    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.refuse_user = False
        self.bare_list = False  # Seerr's list leaves out who wrote each message
        self.pages = [
            [_issue(3, "2026-12-10T10:00:00.000Z"), _issue(2, "2026-12-09T10:00:00.000Z", status=2)],
            [_issue(1, "2026-12-01T10:00:00.000Z")],
        ]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        path = request.url.path
        if path == "/api/v1/issue" and request.method == "GET":
            skip = int(request.url.params["skip"])
            page = 0 if skip == 0 else 1 if skip == 2 else 9
            results = self.pages[page] if page < len(self.pages) else []
            if self.bare_list:
                results = [
                    {**r, "comments": [{k: v for k, v in c.items() if k != "user"} for c in r["comments"]]}
                    for r in results
                ]
            return httpx.Response(200, json={"pageInfo": {"results": 3}, "results": results})
        if request.method == "GET" and path.startswith("/api/v1/issue/"):
            number = int(path.rsplit("/", 1)[1])
            return httpx.Response(200, json=next(r for page in self.pages for r in page if r["id"] == number))
        if path == "/api/v1/movie/603":
            return httpx.Response(200, json={"id": 603, "mediaInfo": {"id": 42}})
        if path == "/api/v1/movie/999":
            return httpx.Response(200, json={"id": 999})  # Seerr has no media for it
        if request.method == "POST" and self.refuse_user and "X-API-User" in request.headers:
            return httpx.Response(403, json={"message": "You do not have permission"})
        if path == "/api/v1/issue" and request.method == "POST":
            body = json.loads(request.content)
            issue = _issue(9, "2026-12-11T10:00:00.000Z", media={"mediaType": "movie", "tmdbId": 603})
            issue["comments"][0]["message"] = body["message"]
            return httpx.Response(200, json=issue)
        if path.startswith("/api/v1/issue/9/"):
            status = 2 if path.endswith("/resolved") else 1
            return httpx.Response(200, json=_issue(9, "2026-12-11T11:00:00.000Z", status=status, comments=2))
        return httpx.Response(404)


def _issues(server: Seerr) -> Any:
    http = ConnectorHttpClient("http://seerr.lan:5055", transport=httpx.MockTransport(server), retries=0)
    handle = ServiceHandle(
        service_id=UUID(int=619), name="Seerr", config={}, secrets={"api_key": "k"}, http=http
    )
    return SeerrConnector().provider("request.issues", handle)


async def test_the_changed_problems_are_read_latest_first_until_the_moment_given() -> None:
    server = Seerr()
    issues = await _issues(server).issues(datetime(2026, 12, 5, tzinfo=UTC))
    assert [i.external_id for i in issues] == ["3", "2"]  # the third is older: the reading stops there
    assert issues[0].kind == "series" and issues[0].ids == {"tmdb": "1399", "tvdb": "121361"}
    assert issues[0].issue_kind == "subtitles" and (issues[0].season, issues[0].episode) == (2, 5)
    assert issues[1].resolved and not issues[0].resolved
    assert issues[0].reporter == "7" and issues[0].reporter_name == "Alex"
    first = server.calls[0].url.params
    assert first["sort"] == "modified" and first["filter"] == "all"
    assert len(await _issues(Seerr()).issues(None)) == 3  # every page when no moment is given


async def test_a_problem_whose_messages_come_without_their_author_is_read_again_on_its_own() -> None:
    server = Seerr()
    server.bare_list = True
    issues = await _issues(server).issues(datetime(2026, 12, 5, tzinfo=UTC))
    assert [c.author for i in issues for c in i.comments] == ["7", "7"]
    assert [c.url.path for c in server.calls if c.url.path.startswith("/api/v1/issue/")] == [
        "/api/v1/issue/3",
        "/api/v1/issue/2",
    ]
    server = Seerr()  # authors given: the list is enough
    await _issues(server).issues(datetime(2026, 12, 5, tzinfo=UTC))
    assert all(c.url.path == "/api/v1/issue" for c in server.calls)


def test_a_problem_s_page_is_named_relative_to_seerr_s_address() -> None:
    assert _issues(Seerr()).page("9") == "issues/9"


async def test_a_problem_is_reported_on_seerr_s_own_media_as_the_member() -> None:
    server = Seerr()
    issue = await _issues(server).report("movie", {"tmdb": "603"}, "audio", "No sound", "7", season=0)
    assert issue is not None and issue.external_id == "9"
    post = server.calls[-1]
    assert post.headers["X-API-User"] == "7"
    assert json.loads(post.content) == {
        "mediaId": 42,
        "issueType": 2,
        "message": "No sound",
        "problemSeason": 0,
        "problemEpisode": 0,
    }


async def test_a_title_seerr_does_not_have_is_not_reported() -> None:
    server = Seerr()
    assert await _issues(server).report("movie", {"tmdb": "999"}, "video", "x", None) is None
    assert await _issues(server).report("series", {"tvdb": "1"}, "video", "x", None) is None  # no TMDB id
    assert all(c.method == "GET" for c in server.calls)


async def test_an_account_seerr_refuses_is_replaced_by_the_portal_s_key_with_the_name() -> None:
    server = Seerr()
    server.refuse_user = True
    issue = await _issues(server).report("movie", {"tmdb": "603"}, "other", "Cut at 1h", "7", signed="Alex")
    assert issue is not None
    retry = server.calls[-1]
    assert "X-API-User" not in retry.headers
    assert json.loads(retry.content)["message"] == "Alex : Cut at 1h"


async def test_messages_and_resolutions_go_to_the_issue() -> None:
    server = Seerr()
    issues = _issues(server)
    answered = await issues.comment("9", "Fixed the file", None, signed="Team")
    assert server.calls[-1].url.path == "/api/v1/issue/9/comment"
    assert json.loads(server.calls[-1].content) == {"message": "Team : Fixed the file"}
    assert len(answered.comments) == 2
    assert (await issues.set_resolved("9", True, None)).resolved
    assert server.calls[-1].url.path == "/api/v1/issue/9/resolved"
    assert not (await issues.set_resolved("9", False, None)).resolved
    assert server.calls[-1].url.path == "/api/v1/issue/9/open"


def test_a_problem_on_something_else_than_a_film_or_a_series_is_ignored() -> None:
    assert map_issue(_issue(1, "2026-12-01T10:00:00Z", media={"mediaType": "music", "tmdbId": 1})) is None
    assert map_issue(_issue(1, "2026-12-01T10:00:00Z", media={"mediaType": "movie"})) is None
    assert map_issue({"id": 1}) is None
