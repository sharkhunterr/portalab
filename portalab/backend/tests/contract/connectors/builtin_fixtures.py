"""Fake HTTP servers for the shipped connectors: canned answers of each API, served through an
``httpx.MockTransport`` so the real ``ConnectorHttpClient`` (headers, redirects, size cap) is exercised."""

import asyncio
import json
from collections.abc import Callable, Mapping
from typing import Any
from uuid import uuid4

import httpx

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle

Scenario = str
Routes = Mapping[str, Any]  # path -> JSON body, or a callable(request) -> JSON body

JELLYFIN: Routes = {
    "/System/Info": {"ServerName": "Home", "Version": "10.10.7", "Id": "abc"},
    "/System/Info/Public": {"ServerName": "Home", "Version": "10.10.7", "Id": "abc"},
    "/Items": {
        "Items": [
            {
                "Id": "m1",
                "Name": "Dune",
                "Type": "Movie",
                "ProductionYear": 2021,
                "ProviderIds": {"Tmdb": "438631", "Imdb": "tt1160419"},
                "RunTimeTicks": 93_600_000_000,
                "ImageTags": {"Primary": "x"},
                "Genres": ["Science Fiction"],
                "DateCreated": "2024-01-02T03:04:05.1234567Z",
            },
            {"Id": "s1", "Name": "Andor", "Type": "Series", "ProviderIds": {"Tvdb": "393189"}},
            {"Id": "se1", "Name": "Season 1", "Type": "Season", "SeriesId": "s1", "IndexNumber": 1},
            {
                "Id": "e1",
                "Name": "Kassa",
                "Type": "Episode",
                "SeriesId": "s1",
                "SeasonId": "se1",
                "IndexNumber": 1,
            },
            {"Id": "x1", "Name": "Folder", "Type": "Folder"},
        ],
        "TotalRecordCount": 5,
    },
    "/Sessions": [
        {
            "Id": "sess",
            "UserId": "u1",
            "DeviceName": "TV",
            "NowPlayingItem": {"Id": "m1", "Name": "Dune", "Type": "Movie", "RunTimeTicks": 93_600_000_000},
            "PlayState": {"PositionTicks": 600_000_000, "IsPaused": False},
        },
        {"Id": "idle", "UserId": "u2"},
    ],
}


def _plex_all(request: httpx.Request) -> Any:
    start = int(request.headers.get("X-Plex-Container-Start", "0"))
    kind = request.url.params.get("type")
    items = {
        "1": [
            {
                "ratingKey": "101",
                "title": "Dune",
                "type": "movie",
                "year": 2021,
                "duration": 9_360_000,
                "thumb": "/library/metadata/101/thumb/1",
                "Guid": [{"id": "tmdb://438631"}],
                "addedAt": 1_700_000_000,
            },
            {"ratingKey": "102", "title": "Arrival", "type": "movie", "year": 2016},
            {"ratingKey": "103", "title": "Heat", "type": "movie", "year": 1995},
        ],
    }.get(kind or "", [])
    page = items[start : start + 2]  # pages of two to exercise paging
    return {"MediaContainer": {"size": len(page), "totalSize": len(items), "Metadata": page}}


PLEX: Routes = {
    "/": {"MediaContainer": {"friendlyName": "Home", "version": "1.41.0"}},
    "/identity": {"MediaContainer": {"machineIdentifier": "abc", "version": "1.41.0"}},
    "/library/sections": {"MediaContainer": {"Directory": [{"key": "1", "type": "movie", "title": "Films"}]}},
    "/library/sections/1/all": _plex_all,
    "/status/sessions": {
        "MediaContainer": {
            "Metadata": [
                {
                    "sessionKey": "7",
                    "ratingKey": "101",
                    "title": "Dune",
                    "type": "movie",
                    "viewOffset": 60_000,
                    "duration": 9_360_000,
                    "User": {"id": "1", "title": "jo"},
                    "Player": {"state": "paused"},
                },
                {  # #47: a live TV programme — a guide entry, not a library item
                    "sessionKey": "8",
                    "ratingKey": "9001",
                    "live": 1,
                    "type": "episode",
                    "grandparentTitle": "Caméra café (Espagne)",
                    "title": "Episode 3",
                    "viewOffset": 0,
                    "duration": 1_800_000,
                    "Media": [{"channelCallSign": "5COF", "channelTitle": "5 Coffee TV"}],
                    "User": {"id": "2", "title": "thibaut"},
                    "Player": {"state": "playing"},
                },
            ]
        }
    },
}

RADARR: Routes = {
    "/api/v3/system/status": {"appName": "Radarr", "version": "5.14.0", "instanceName": "Radarr"},
    "/api/v3/calendar": lambda request: CALENDAR_RADARR,
    "/api/v3/queue": lambda request: {
        "records": [
            {
                "id": 31,
                "movie": {"title": "Dune: Part Three", "tmdbId": 1170608},
                "size": 1000,
                "sizeleft": 250,
                "status": "downloading",
                "trackedDownloadState": "downloading",
                "estimatedCompletionTime": "2026-10-05T12:00:00Z",
            },
            {
                "id": 32,
                "movie": {"title": "Heat", "tmdbId": 949},
                "size": 10,
                "sizeleft": 0,
                "status": "completed",
                "trackedDownloadState": "importPending",
            },
        ]
    },
    "/api/v3/movie": [
        {
            "id": 1,
            "title": "Dune",
            "year": 2021,
            "tmdbId": 438631,
            "imdbId": "tt1160419",
            "hasFile": True,
            "runtime": 156,
            "images": [{"coverType": "poster"}],
            "added": "2024-01-01T00:00:00Z",
        },
        {"id": 2, "title": "Heat", "year": 1995, "tmdbId": 949, "hasFile": False},
    ],
}

SONARR: Routes = {
    "/api/v3/system/status": {"appName": "Sonarr", "version": "4.0.10"},
    "/api/v3/history/series": [],
    "/api/v3/episode": [
        {
            "id": 501,
            "seriesId": 5,
            "seasonNumber": 1,
            "episodeNumber": 1,
            "title": "Kassa",
            "airDateUtc": "2022-09-21T07:00:00Z",
            "hasFile": True,
        },
        {
            "id": 502,
            "seriesId": 5,
            "seasonNumber": 3,
            "episodeNumber": 1,
            "title": "TBA",
            "airDateUtc": "2027-01-10T08:00:00Z",
            "hasFile": False,
        },
        {"id": 503, "seriesId": 5, "seasonNumber": 3, "episodeNumber": 2, "hasFile": False},
        {"id": 504, "seriesId": 5, "episodeNumber": 9},
    ],
    "/api/v3/calendar": lambda request: CALENDAR_SONARR,
    "/api/v3/queue": lambda request: {
        "records": [
            {
                "id": 41,
                "series": {"title": "Andor", "tvdbId": 393189},
                "episode": {"title": "Premiere", "seasonNumber": 3, "episodeNumber": 1},
                "size": 0,
                "status": "queued",
            }
        ]
    },
    "/api/v3/series": [
        {
            "id": 5,
            "title": "Andor",
            "year": 2022,
            "tvdbId": 393189,
            "statistics": {"episodeFileCount": 3},
            "seasons": [
                {"seasonNumber": 0, "statistics": {"episodeFileCount": 0}},
                {"seasonNumber": 1, "statistics": {"episodeFileCount": 3}},
            ],
        },
    ],
}


def _seerr_requests(request: httpx.Request) -> Any:
    results = [
        {
            "id": 11,
            "status": 2,
            "type": "movie",
            "media": {"mediaType": "movie", "tmdbId": 438631, "status": 5},
            "requestedBy": {"id": 3},
            "updatedAt": "2024-02-02T00:00:00.000Z",
        },
        {
            "id": 12,
            "status": 1,
            "type": "tv",
            "media": {"mediaType": "tv", "tmdbId": 83867, "tvdbId": 393189, "status": 2},
        },
    ]
    skip = int(request.url.params.get("skip", "0"))
    return {"pageInfo": {"pages": 1, "results": len(results)}, "results": results[skip : skip + 100]}


SEERR: Routes = {
    "/api/v1/settings/main": {"applicationTitle": "Requests"},
    "/api/v1/status": {"version": "2.5.0", "commitTag": "v2.5.0"},
    "/api/v1/request": _seerr_requests,
    "/api/v1/movie/438631": {"title": "Dune"},
    "/api/v1/tv/83867": {"name": "Andor"},
}

ROMM: Routes = {
    "/api/users/me": {"username": "portal"},
    "/api/heartbeat": {"SYSTEM": {"VERSION": "4.0.0"}},
    "/api/roms": {
        "items": [
            {
                "id": 1,
                "name": "Super Metroid",
                "igdb_id": 1103,
                "platform_name": "SNES",
                "first_release_date": 763_084_800_000,
                "path_cover_large": "roms/2/1/cover/big.png?ts=1",
            },
            {"id": 2, "fs_name_no_ext": "Unknown Game", "platform_display_name": "GBA"},
        ],
        "total": 2,
    },
}


def _tautulli(request: httpx.Request) -> Any:
    if request.url.params.get("apikey") != "tautulli-secret-key":
        return {"response": {"result": "error", "message": "Invalid apikey", "data": {}}}
    cmd = request.url.params.get("cmd")
    if cmd == "get_tautulli_info":
        return {"response": {"result": "success", "data": {"tautulli_version": "v2.15.0"}}}
    if cmd == "get_users":
        return {
            "response": {
                "result": "success",
                "data": [
                    {"user_id": 0, "username": "Local"},
                    {"user_id": 1234, "username": "jo", "friendly_name": "Jo", "email": "jo@home.lan"},
                ],
            }
        }
    if cmd == "get_history":
        rows = [
            {
                "id": 1,
                "started": 1_700_000_000,
                "stopped": 1_700_009_000,
                "play_duration": 8_400,
                "percent_complete": 96,
                "user_id": 1234,
                "media_type": "movie",
                "rating_key": 101,
                "title": "Dune",
                "year": 2021,
                "guid": "plex://movie/5d77",
                "guids": ["tmdb://438631", "imdb://tt1160419"],
                "player": "Living room TV",
                "platform": "Android",
            },
            {
                "id": 2,
                "started": 1_700_100_000,
                "stopped": 1_700_102_000,
                "play_duration": 2_000,
                "percent_complete": 40,
                "user_id": 1234,
                "media_type": "episode",
                "rating_key": 202,
                "title": "Kassa",
                "grandparent_title": "Andor",
            },
            {
                "id": 3,
                "started": 1_700_200_000,
                "play_duration": 3_600,
                "user_id": 1234,
                "media_type": "episode",
                "live": 1,
                "title": "Journal",
                "grandparent_title": "Le 20h",
            },
            {"id": 4, "started": None, "user_id": 1234, "media_type": "movie"},
        ]
        start = int(request.url.params.get("start", "0"))
        return {"response": {"result": "success", "data": {"data": rows[start:]}}}
    return {"response": {"result": "error", "message": "Unknown command"}}


TAUTULLI: Routes = {"/api/v2": _tautulli}

GRIMMORY_BOOKS = [
    {
        "id": 1,
        "libraryId": 1,
        "primaryFile": {"bookType": "EPUB"},
        "lastReadTime": "2024-03-01T10:00:00Z",
        "metadata": {
            "title": "Dune",
            "authors": ["Frank Herbert"],
            "categories": ["Science Fiction"],
            "publishedDate": "1965-08-01",
            "isbn13": "9780441172719",
            "pageCount": 688,
            "seriesName": "Dune",
            "seriesNumber": 1,
        },
    },
    {
        "id": 2,
        "libraryId": 2,
        "primaryFile": {"bookType": "AUDIOBOOK"},
        "metadata": {
            "title": "Project Hail Mary",
            "authors": [{"name": "Andy Weir"}],
            "narrator": "Ray Porter",
        },
    },
    {"id": 3, "metadata": {}},
]


def _grimmory_sessions(request: httpx.Request) -> Any:
    book = request.url.path.rsplit("/", 1)[-1]
    if book != "1" or request.url.params.get("page", "0") != "0":
        return []
    return [
        {
            "id": 77,
            "bookId": 1,
            "bookType": "EPUB",
            "startTime": "2024-03-01T09:00:00Z",
            "endTime": "2024-03-01T10:00:00Z",
            "durationSeconds": 3600,
            "startProgress": 10.0,
            "endProgress": 25.0,
        }
    ]


GRIMMORY: Routes = {
    "/api/v1/auth/login": {"accessToken": "grimmory-access", "refreshToken": "r", "expires": 3600},
    "/api/v1/healthcheck": {"status": "UP"},
    "/api/v1/libraries": [{"id": 1, "name": "Books"}, {"id": 2, "name": "Audio"}],
    "/api/v1/books": GRIMMORY_BOOKS,
    "/api/v1/users": [{"id": 9, "username": "portal", "name": "Portal", "email": "p@home.lan"}],
    "/api/v1/reading-sessions/book/1": _grimmory_sessions,
    "/api/v1/reading-sessions/book/2": _grimmory_sessions,
    "/api/v1/reading-sessions/book/3": _grimmory_sessions,
}

TMDB_MOVIE = {
    "id": 438631,
    "imdb_id": "tt1160419",
    "title": "Dune",
    "original_title": "Dune",
    "tagline": "Beyond fear, destiny awaits.",
    "overview": "Paul Atreides…",
    "genres": [{"id": 878, "name": "Science-Fiction"}],
    "release_date": "2021-09-15",
    "runtime": 156,
    "budget": 165_000_000,
    "revenue": 402_027_830,
    "vote_average": 7.8,
    "vote_count": 12000,
    "status": "Released",
    "production_countries": [{"iso_3166_1": "US"}],
    "spoken_languages": [{"english_name": "English"}],
    "production_companies": [{"name": "Legendary Pictures"}],
    "belongs_to_collection": {"id": 726871, "name": "Dune - Saga", "poster_path": "/coll.jpg"},
    "poster_path": "/poster.jpg",
    "backdrop_path": "/backdrop.jpg",
    "credits": {
        "cast": [
            {"id": 1190668, "name": "Timothée Chalamet", "character": "Paul", "profile_path": "/tc.jpg"}
        ],
        "crew": [{"id": 137427, "name": "Denis Villeneuve", "job": "Director", "department": "Directing"}],
    },
    "keywords": {"keywords": [{"name": "desert"}]},
    "release_dates": {
        "results": [{"iso_3166_1": "FR", "release_dates": [{"certification": "Tous publics"}]}]
    },
}

TMDB: Routes = {
    "/3/configuration": {"images": {"secure_base_url": "https://image.tmdb.org/t/p/"}},
    "/3/movie/438631": TMDB_MOVIE,
    "/3/find/tt1160419": {"movie_results": [{"id": 438631}], "tv_results": []},
    # issue 361: a saga's films
    "/3/collection/726871": {
        "id": 726871,
        "name": "Dune - Saga",
        "parts": [
            {"id": 438631, "title": "Dune", "release_date": "2021-09-15", "poster_path": "/dune.jpg"},
            {
                "id": 693134,
                "title": "Dune : Deuxième partie",
                "release_date": "2024-02-27",
                "media_type": "movie",
            },
            {"id": 9, "title": "Not a film", "media_type": "tv"},
        ],
    },
    "/3/search/movie": {"results": [{"id": 438631}]},
}

CALENDAR_RADARR = [
    {
        "id": 3,
        "title": "Dune: Part Three",
        "tmdbId": 1170608,
        "inCinemas": "2026-12-18T00:00:00Z",
        "digitalRelease": "2027-02-01T00:00:00Z",
        "hasFile": False,
    }
]
CALENDAR_SONARR = [
    {
        "id": 40,
        "seriesId": 5,
        "seasonNumber": 3,
        "episodeNumber": 1,
        "title": "Premiere",
        "airDateUtc": "2026-11-02T02:00:00Z",
        "hasFile": False,
        "series": {"title": "Andor", "tvdbId": 393189},
    }
]

# 027: Authentik — the single sign-on; users and groups (a POST answers as Authentik does)
AUTHENTIK = {
    "/api/v3/core/users/me/": {"user": {"pk": 1, "username": "portal"}},
    "/api/v3/core/users/": lambda request: (
        {"pk": 42, "username": "ursula"}
        if request.method == "POST"
        else {
            "pagination": {"next": 0},
            "results": [{"pk": 7, "username": "ada", "email": "ada@example.org"}]
            if request.url.params.get("email") in (None, "ada@example.org")
            else [],
        }
    ),
    "/api/v3/core/groups/": {"pagination": {"next": 0}, "results": [{"pk": "g-uuid", "name": "romm-users"}]},
    "/api/v3/core/groups/g-uuid/add_user/": {},
    "/api/v3/core/groups/g-uuid/remove_user/": {},
    "/api/v3/core/users/42/recovery/": {"link": "https://sso.example.org/recovery/abc"},
}

# #57: Maintainerr — a film collection deleting after 30 days, a show collection without a delay, an
# inactive collection (skipped); the status is a JSON document encoded as a string


def _rule(
    section: int,
    first: list[int],
    action: int,
    *,
    custom: tuple[int, str] | None = None,
    last: list[int] | None = None,
    operator: str | None = None,
) -> dict[str, Any]:
    """One condition as Maintainerr keeps it: a JSON document in a string."""
    rule: dict[str, Any] = {"firstVal": first, "action": action, "operator": operator, "section": section}
    if custom:
        rule["customVal"] = {"ruleTypeId": custom[0], "value": custom[1]}
    if last:
        rule["lastVal"] = last
    return {"section": section, "isActive": True, "ruleJson": json.dumps(rule)}


MAINTAINERR: Routes = {
    "/api/app/status": '{"status": 1, "version": "2.19.0", "commitTag": "v2.19.0", "updateAvailable": false}',
    "/api/collections": [
        {"id": 1, "title": "Old films", "isActive": True, "deleteAfterDays": 30, "type": "movie"},
        {"id": 2, "title": "Abandoned shows", "isActive": True, "deleteAfterDays": None, "type": "show"},
        {"id": 3, "title": "Paused", "isActive": False, "deleteAfterDays": 7, "type": "movie"},
    ],
    "/api/collections/media/": lambda request: {
        "1": [
            {"mediaServerId": "101", "tmdbId": 949, "addDate": "2026-10-01T10:00:00.000Z", "sizeBytes": 4000},
            {"plexId": 102, "addDate": "2026-10-02T10:00:00.000Z"},  # Maintainerr 1.x
            {"mediaServerId": "103"},  # no date: skipped
        ],
        "2": [{"mediaServerId": "201", "tvdbId": 77, "addDate": "2026-09-01T00:00:00.000Z"}],
        "3": [{"mediaServerId": "301", "addDate": "2026-09-01T00:00:00.000Z"}],
    }.get(request.url.params.get("collectionId", ""), []),
    "/api/rules/exclusion": {"code": 1, "result": "Success", "message": "Success"},
    # issue 677: never watched, and in the library for 90 days; or not requested and rated under 5
    "/api/rules": [
        {
            "id": 11,
            "collectionId": 1,
            "useRules": True,
            "rules": [
                _rule(0, [0, 5], 2, custom=(0, "0")),
                _rule(0, [0, 0], 5, custom=(0, "7776000"), operator="0"),
                _rule(1, [3, 6], 2, custom=(3, "0"), operator="1"),
                _rule(1, [0, 22], 1, custom=(0, "5"), operator="0"),
            ],
        }
    ],
    "/api/rules/constants": {
        "applications": [
            {
                "id": 0,
                "name": "Plex",
                "props": [
                    {"id": 0, "name": "addDate", "humanName": "Date added", "type": {"key": "1"}},
                    {"id": 5, "name": "viewCount", "humanName": "Times viewed", "type": {"key": "0"}},
                    {"id": 22, "name": "rating_critics", "humanName": "Critics rating", "type": {"key": "0"}},
                ],
            },
            {
                "id": 3,
                "name": "Seerr",
                "props": [{"id": 6, "name": "isRequested", "humanName": "Requested", "type": {"key": "3"}}],
            },
        ]
    },
    "/api/rules/test": {
        "code": 1,
        "result": [
            {
                "mediaServerId": "101",
                "result": True,
                "sectionResults": [
                    {
                        "id": 0,
                        "result": True,
                        "ruleResults": [
                            {"action": "equals", "firstValue": 0, "secondValue": 0, "result": True},
                            {
                                "action": "before",
                                "operator": "AND",
                                "firstValue": "2026-05-01T10:00:00.000Z",
                                "secondValue": "2026-09-01T10:00:00.000Z",
                                "result": True,
                            },
                        ],
                    },
                    # the second condition of this group was not looked at: the first one already said no
                    {
                        "id": 1,
                        "operator": "OR",
                        "result": False,
                        "ruleResults": [
                            {"action": "equals", "firstValue": 1, "secondValue": 0, "result": False}
                        ],
                    },
                ],
            }
        ],
    },
}

# issue 169: Ollama — a chat model in memory, another on disk (an older server: no « capabilities »), an
# embedding model
OLLAMA: Routes = {
    "/api/version": {"version": "0.34.3"},
    "/api/tags": {
        "models": [
            {
                "name": "qwen3:8b",
                "size": 5225388164,
                "details": {"family": "qwen3", "parameter_size": "8.2B", "quantization_level": "Q4_K_M"},
                "capabilities": ["completion", "tools", "thinking"],
            },
            {
                "name": "mistral:7b",
                "size": 4372824384,
                "details": {"family": "llama", "parameter_size": "7.2B"},
            },
            {
                "name": "nomic-embed-text:latest",
                "size": 274302450,
                "details": {"family": "nomic-bert", "families": ["nomic-bert"]},
            },
            {"size": 1},  # no name: skipped
        ]
    },
    "/api/ps": {"models": [{"name": "qwen3:8b", "size": 6295440588, "size_vram": 6295440588}]},
}

# issue 229: fanart.tv — a film's artwork (a textless background, an English one, clearart, an image on
# another host: skipped), a series' characters
FANART: Routes = {
    "/v3/movies/550": {
        "name": "Fight Club",
        "tmdb_id": "550",
        "moviebackground": [
            {
                "id": "1",
                "url": "https://assets.fanart.tv/fanart/movies/550/moviebackground/fc-1.jpg",
                "lang": "",
                "likes": "7",
            },
            {
                "id": "2",
                "url": "https://assets.fanart.tv/fanart/movies/550/moviebackground/fc-2.jpg",
                "lang": "en",
                "likes": "2",
            },
        ],
        "hdmovieclearart": [
            {
                "id": "3",
                "url": "https://assets.fanart.tv/fanart/movies/550/hdmovieclearart/fc-3.png",
                "lang": "00",
                "likes": "4",
            }
        ],
        "movieposter": [
            {"id": "4", "url": "https://elsewhere.example/poster.jpg", "lang": "en", "likes": "9"}
        ],
    },
    "/v3/tv/121361": {
        "name": "Game of Thrones",
        "characterart": [
            {
                "id": "5",
                "url": "https://assets.fanart.tv/fanart/tv/121361/characterart/got-5.png",
                "lang": "",
                "likes": "3",
            }
        ],
    },
}

# issue 229: SearXNG — images for a query (a resolution written two ways, a hit without an image skipped)
SEARXNG: Routes = {
    "/healthz": "OK",
    "/search": {
        "query": "x",
        "results": [
            {
                "img_src": "https://images.example/maverick.jpg",
                "title": "Tom Cruise as Capt Pete Mitchell in Top Gun: Maverick",
                "resolution": "1600x900",
                "engine": "brave.images",
            },
            {
                "img_src": "https://images.example/b.jpg",
                "title": "Maverick",
                "resolution": "800 \u00d7 600",
                "engine": "bing images",
            },
            {"title": "no image", "engine": "google"},
            {"img_src": "ftp://images.example/c.jpg", "title": "not http", "engine": "x"},
        ],
    },
}

# issue 231: TheTVDB — a sign-in, a film found by its TMDB id (the same number is also a series'), its roles:
# one with its own image, one showing only its actor (left out), one image on another host, a director
_TVDB_ROLE = "https://artworks.thetvdb.com/banners/person/310297/5ed088225ea2c.jpg"
THETVDB: Routes = {
    "/login": {"status": "success", "data": {"token": "tvdb-token"}},
    "/search/remoteid/157336": {
        "status": "success",
        "data": [{"series": {"id": 999}}, {"movie": {"id": 131079, "name": "Interstellar"}}],
    },
    "/movies/131079": {"status": "success", "data": {"id": 131079, "name": "Interstellar"}},
    "/movies/131079/extended": {
        "status": "success",
        "data": {
            "id": 131079,
            "characters": [
                {
                    "peopleType": "Actor",
                    "sort": 2,
                    "personName": "Anne Hathaway",
                    "name": "Brand",
                    "image": "",
                    "personImgURL": "https://artworks.thetvdb.com/banners/person/1/primary.jpg",
                },
                {
                    "peopleType": "Actor",
                    "sort": 1,
                    "personName": "Matthew McConaughey",
                    "name": "Cooper",
                    "image": _TVDB_ROLE,
                    "personImgURL": "https://artworks.thetvdb.com/banners/person/310297/6401d1e051e7d.jpg",
                },
                {
                    "peopleType": "Actor",
                    "sort": 3,
                    "personName": "Jessica Chastain",
                    "name": "Murph",
                    "image": "https://elsewhere.example/murph.jpg",
                },
                {"peopleType": "Director", "sort": 0, "personName": "Christopher Nolan", "image": _TVDB_ROLE},
            ],
        },
    },
}


def _hardcover(request: httpx.Request) -> Any:
    """Issue 362: Hardcover's GraphQL API — each query answered by its name."""
    asked = json.loads(request.content)
    query, variables = asked["query"], asked.get("variables") or {}
    if "query Status" in query:
        return {"data": {"authors": [{"id": 1}]}}
    if "query Parts" in query:  # #371: 103 is a part (3.1) of a longer book
        parts = [
            {
                "id": 103,
                "book_series": [{"position": 3.1, "series_id": 5513}, {"position": 4, "series_id": 10896}],
            }
        ]
        return {"data": {"books": [b for b in parts if b["id"] in variables["ids"]]}}
    if "query Wholes" in query:  # #371: the books at place 3 — the original, its translation, a namesake
        return {
            "data": {
                "book_series": [
                    {"position": 3, "series_id": 5513, "book": {"id": 149300, "canonical_id": None}},
                    {"position": 3, "series_id": 5513, "book": {"id": 1980360, "canonical_id": 149300}},
                    {"position": 3, "series_id": 5513, "book": {"id": 740, "canonical_id": None}},
                ]
            }
        }
    if "query Merged" in query:  # #371: a French translation (5550) merged into « Royal Assassin » (102)
        return {"data": {"books": [{"id": 5550, "canonical_id": 102}] if 102 in variables["ids"] else []}}
    if "query Titles" in query:  # #371: books' titles in French
        french = [
            {"book_id": 101, "title": "L'Apprenti assassin"},
            {"book_id": 5550, "title": "L'Assassin du roi"},
            {"book_id": 101, "title": "Apprenti (poche)"},
        ]
        return {"data": {"editions": french if variables["language"] == "fr" else []}}
    if "query Book" in query:  # #367: a book's sheet; 102 merged into 101
        if variables["id"] == 102:
            return {
                "data": {"books_by_pk": {"id": 102, "title": "Royal Assassin (dup)", "canonical_id": 101}}
            }
        if variables["id"] != 101:
            return {"data": {"books_by_pk": None}}
        edition = {"language": None, "reading_format": None, "publisher": None, "image": None}
        return {
            "data": {
                "books_by_pk": {
                    "id": 101,
                    "title": "Assassin's Apprentice",
                    "subtitle": None,
                    "description": "Young Fitz is the bastard son of the noble Prince Chivalry.",
                    "release_date": "1995-05-01",
                    "release_year": 1995,
                    "pages": 435,
                    "rating": 4.1,
                    "ratings_count": 3000,
                    "users_count": 9000,
                    "canonical_id": None,
                    "image": {"url": "https://assets.hardcover.app/edition/1/apprentice.jpg"},
                    "cached_tags": {
                        "Genre": [{"tag": "Fantasy", "count": 9}, {"tag": "Epic", "count": 12}],
                        "Mood": [{"tag": "adventurous", "count": 4}],
                    },
                    "contributions": [
                        {"contribution": None, "author": {"name": "Robin Hobb"}},
                        {"contribution": "Narrator", "author": {"name": "Paul Boehmer"}},
                    ],
                    "book_series": [
                        {"position": 1, "series": {"name": "Farseer"}},
                        {"position": None, "series": {"name": "The Realm of the Elderlings"}},
                    ],
                    "editions": [
                        {
                            **edition,
                            "title": "L'Apprenti assassin",
                            "isbn_13": "978-2-290-30251-2",
                            "isbn_10": None,
                            "asin": None,
                            "release_date": "1998-03-01",
                            "audio_seconds": None,
                            "users_count": 40,
                            "language": {"code2": "FR"},
                            "reading_format": {"format": "Read"},
                            "publisher": {"name": "J'ai Lu"},
                            "image": {"url": "https://elsewhere.example/x.jpg"},
                        },
                        {
                            **edition,
                            "title": "Assassin's Apprentice",
                            "isbn_13": None,
                            "isbn_10": None,
                            "asin": "B00AUDIO01",
                            "release_date": None,
                            "audio_seconds": 60000,
                            "users_count": 12,
                            "language": {"code2": "en"},
                        },
                        {  # tells nothing of itself
                            **edition,
                            "title": "Assassin's Apprentice",
                            "isbn_13": None,
                            "isbn_10": None,
                            "asin": None,
                            "release_date": None,
                            "audio_seconds": None,
                            "users_count": 0,
                        },
                    ],
                }
            }
        }
    if "query Search" in query and variables["type"] == "author":
        return {
            "data": {
                "search": {
                    "ids": ["204214", "9"],
                    "results": {
                        "hits": [
                            {"document": {"id": "204214", "name": "Robin Hobb", "books_count": 80}},
                            {"document": {"id": "9", "name": "Robin Hobbs", "books_count": 2}},
                        ]
                    },
                }
            }
        }
    if "query Search" in query and variables["type"] == "book":  # #373: books by words of their title
        return {
            "data": {
                "search": {
                    "ids": ["101", "543680", "2641752"],
                    "results": {
                        "hits": [
                            {
                                "document": {
                                    "id": "101",
                                    "title": "Assassin's Apprentice",
                                    "release_year": 1995,
                                    "author_names": ["Robin Hobb", "Stephen Youll"],
                                    "users_count": 9000,
                                    "image": {"url": "https://assets.hardcover.app/edition/1/apprentice.jpg"},
                                }
                            },
                            {
                                "document": {
                                    "id": "543680",
                                    "title": "Omnibus",
                                    "compilation": True,
                                    "users_count": 69,
                                }
                            },
                            {"document": {"id": "2641752", "title": "Nobody's", "users_count": 0}},
                        ]
                    },
                }
            }
        }
    if "query Search" in query:  # a series
        return {"data": {"search": {"ids": ["7", "8"], "results": {"hits": []}}}}
    if "query Author" in query:
        book = {
            "id": 101,
            "title": "Assassin's Apprentice",
            "release_year": 1995,
            "users_count": 9000,
            "rating": 4.1,
            "ratings_count": 3000,
            "image": {"url": "https://assets.hardcover.app/edition/1/apprentice.jpg"},
        }
        other = {
            "id": 102,
            "title": "Royal Assassin",
            "users_count": 5000,
            "image": {"url": "https://evil.example/x.jpg"},
        }
        stray = {"id": 109, "title": "Asesino real", "users_count": 10}  # a translation few read
        return {
            "data": {
                "authors": [
                    {
                        "id": 204214,
                        "name": "Robin Hobb",
                        "bio": "An American writer.",
                        "born_date": "1952-03-05",
                        "image": {"url": "https://assets.hardcover.app/author/204214/photo.jpeg"},
                        "contributions": [{"book": book}, {"book": other}, {"book": book}, {"book": stray}],
                    }
                ]
            }
        }
    if "query Series" in query:
        return {
            "data": {
                "series": [
                    {
                        "id": 7,
                        "name": "Farseer",
                        "book_series": [{"position": 1, "book": {"id": 1, "title": "Other"}}],
                    },
                    {"id": 6, "name": "Farseer", "book_series": []},  # a namesake readers left empty
                    {
                        "id": 8,
                        "name": "L'Assassin royal",
                        "author": {"name": "Robin Hobb"},
                        "book_series": [
                            # a translation: its own book, merged into the original
                            {
                                "position": 1,
                                "featured": True,
                                "details": "1",
                                "book": {"id": 555, "title": "L'Apprenti assassin", "canonical": {"id": 101}},
                            },
                            {
                                "position": 1,
                                "book": {"id": 556, "title": "Учень убивці", "canonical": {"id": 101}},
                            },
                            {"position": 1.5, "book": {"id": 300, "title": "A novella"}},
                            # an omnibus featured at that place, and the volume itself
                            {
                                "position": 2,
                                "featured": True,
                                "details": "1-3",
                                "book": {"id": 400, "title": "Omnibus"},
                            },
                            {
                                "position": 2,
                                "featured": True,
                                "details": "2",
                                "book": {"id": 102, "title": "L'Assassin du roi"},
                            },
                            {
                                "position": 3,
                                "book": {"id": 103, "title": "La Nef du crépuscule", "is_partial_book": True},
                            },
                        ],
                    },
                ]
            }
        }
    if "query ByIsbn" in query:
        edition = {"isbn_13": "9780553573398", "isbn_10": "0553573403"}
        return {
            "data": {
                "editions": [
                    {**edition, "book": {"id": 555, "title": "L'Apprenti assassin", "canonical": {"id": 101}}}
                ]
            }
        }
    if "query BySlug" in query:
        return {"data": {"books": [{"slug": "royal-assassin", "id": 102, "title": "Royal Assassin"}]}}
    if "query ByTitle" in query:
        hobb = [{"author": {"name": "Robin Hobb"}}]
        return {
            "data": {
                "editions": [
                    {
                        "title": "La nef du crépuscule",
                        "book": {"id": 103, "title": "Ship", "contributions": hobb},
                    },
                    # the same title by someone else
                    {
                        "title": "La nef du crépuscule",
                        "book": {
                            "id": 900,
                            "title": "Other",
                            "contributions": [{"author": {"name": "Jane Doe"}}],
                        },
                    },
                ]
            }
        }
    return {"errors": [{"message": "unknown query"}]}


HARDCOVER = {"/v1/graphql": _hardcover}


def _igdb_games(request: httpx.Request) -> Any:
    """#368: IGDB's games — a franchise's (by ids), or one game's sheet (by its id); #373: found by words."""
    body = request.content.decode()
    if body.startswith("search "):
        return [
            {
                "id": 7346,
                "name": "Breath of the Wild",
                "first_release_date": 1488499200,
                "cover": {"image_id": "co3p2d"},
                "involved_companies": [
                    {"developer": False, "company": {"name": "Nintendo"}},
                    {"developer": True, "company": {"name": "Nintendo EPD"}},
                ],
                "game_type": 0,
            },
            {"id": 9000, "name": "Breath of the Wild - DLC", "parent_game": 7346, "game_type": 1},
        ]
    if body.startswith("fields age_ratings"):  # issue 500: a game's age ratings, asked apart
        if "where id = 7346;" not in body:
            return [{"id": 1}]
        return [
            {
                "id": 7346,
                "age_ratings": [
                    {"organization": {"name": "PEGI"}, "rating_category": {"rating": "Twelve"}},
                    {"organization": {"name": "ESRB"}, "rating_category": {"rating": "E10"}},
                    {"rating_category": {"rating": "T"}},  # no board: says nothing
                ],
            }
        ]
    if "summary" not in body:  # a franchise's games
        return [
            {
                "id": 1022,
                "name": "The Legend of Zelda",
                "first_release_date": 509328000,
                "cover": {"image_id": "co1uii"},
                "total_rating": 84.6,
                "total_rating_count": 900,
                "game_type": 0,
            },
            {"id": 1025, "name": "Zelda II", "first_release_date": 537926400, "game_type": 0},
            {
                "id": 7346,
                "name": "Breath of the Wild",
                "first_release_date": 1488499200,
                "total_rating": 96.9,
                "total_rating_count": 4000,
                "game_type": 0,
            },
            {"id": 9000, "name": "Breath of the Wild - DLC Pack", "game_type": 1},
            {"id": 9001, "name": "Breath of the Wild (Switch)", "version_parent": 7346, "game_type": 0},
        ]
    if "where id = 7346;" in body:
        return [
            {
                "id": 7346,
                "name": "The Legend of Zelda: Breath of the Wild",
                "summary": "Step into a world of discovery.",
                "first_release_date": 1488499200,
                "cover": {"image_id": "co3p2d"},
                "screenshots": [{"image_id": "sc6lvu"}, {"image_id": "../evil"}],
                "artworks": [{"image_id": "ar5s3"}],
                "genres": [{"name": "Adventure"}, {"name": "Role-playing (RPG)"}],
                "themes": [{"name": "Open world"}],
                "game_modes": [{"name": "Single player"}],
                "platforms": [{"name": "Nintendo Switch"}, {"name": "Wii U"}],
                "involved_companies": [
                    {"developer": True, "publisher": False, "company": {"name": "Nintendo EPD"}},
                    {"developer": False, "publisher": True, "company": {"name": "Nintendo"}},
                ],
                "franchises": [{"name": "The Legend of Zelda"}],
                "total_rating": 96.9,
                "total_rating_count": 4000,
                "videos": [{"video_id": "zw47_q9wbBE"}],
                "alternative_names": [{"name": "Zelda BOTW", "comment": "Acronym"}],
                "game_localizations": [{"name": "ゼルダの伝説", "region": {"identifier": "ja-JP"}}],
            }
        ]
    return []


IGDB = {
    "/oauth2/token": {"access_token": "igdb-app-token", "expires_in": 5000000, "token_type": "bearer"},
    "/v4/platforms": [{"id": 6}],
    "/v4/franchises": lambda request: (
        [{"id": 596, "name": "The Legend of Zelda", "games": [1022, 1025, 7346, 9000, 9001]}]
        if '"the legend of zelda"' in request.content.decode().lower()
        else []
    ),
    "/v4/collections": lambda request: (
        [{"id": 106, "name": "The Legend of Zelda", "games": [1022]}]
        if '"the legend of zelda"' in request.content.decode().lower()
        else []
    ),
    "/v4/games": _igdb_games,
}

# issue 682: Tracearr — two pages of alerts (one broken, one of an account it no longer knows), one person
# with two accounts
_ACCOUNTS = [
    {"server_user_id": "su-1", "external_user_id": "1234567", "server_type": "plex"},
    {"server_user_id": "su-2", "external_user_id": "jf-guid", "server_type": "jellyfin"},
]


def _violations(request: httpx.Request) -> Any:
    if request.url.params.get("cursor") == "next":
        other = {
            "id": "v2",
            "created_at": "2026-12-20T10:00:00.000Z",
            "rule": {"name": "Sharing"},
            "user": {"server_user_id": "gone", "username": "Bob"},
        }
        return {"data": [other, {"id": "broken"}], "meta": {"nextCursor": None}}
    conditions = [
        {"field": "concurrent_streams", "operator": "gt", "threshold": 2, "actual": 3, "matched": True}
    ]
    first = {
        "id": "v1",
        "severity": "high",
        "created_at": "2026-12-28T10:00:05.000Z",
        "rule": {"id": "r1", "name": "Too many streams"},
        "server": {"id": "s1", "name": "Attic", "type": "plex"},
        "user": {"id": "p1", "server_user_id": "su-1", "username": "Alice"},
        "data": {
            "evidence": [{"matched": True, "conditions": conditions}],
            "mediaTitle": "Inception",
            "ipAddress": "81.2.69.142",
        },
    }
    return {"data": [first], "meta": {"nextCursor": "next"}}


TRACEARR: Routes = {
    "/api/v2/public/servers": {"data": [{"id": "s1", "name": "Attic", "type": "plex"}]},
    "/api/v2/public/violations": _violations,
    "/api/v2/public/users": {"data": [{"id": "p1", "accounts": _ACCOUNTS}], "meta": {"nextCursor": None}},
    "/api/v1/public/users": {
        "data": [{"id": "p1", "trustScore": 62, "totalViolations": 2}],
        "meta": {"total": 1, "page": 1, "pageSize": 100},
    },
}

SECRETS = {
    "jellyfin": {"api_key": "jf-secret-key"},
    "plex": {"token": "plex-secret-token"},
    "radarr": {"api_key": "radarr-secret-key"},
    "sonarr": {"api_key": "sonarr-secret-key"},
    "seerr": {"api_key": "seerr-secret-key"},
    "romm": {"password": "romm-secret-pass"},
    "tautulli": {"api_key": "tautulli-secret-key"},
    "grimmory": {"password": "grimmory-secret-pass"},
    "tmdb": {"api_key": "tmdb-secret-key"},
    "fanart": {"api_key": "fanart-secret-key"},
    "thetvdb": {"api_key": "tvdb-secret-key"},
    "hardcover": {"api_key": "Bearer hardcover-secret-token"},
    "igdb": {"client_secret": "igdb-secret-client"},
    "searxng": {},
    "authentik": {"api_token": "authentik-secret-token"},
    "maintainerr": {},
    "tracearr": {"api_key": "trr_pub_secret"},
    "ollama": {},
}
ROUTES = {
    "jellyfin": JELLYFIN,
    "plex": PLEX,
    "radarr": RADARR,
    "sonarr": SONARR,
    "seerr": SEERR,
    "romm": ROMM,
    "tautulli": TAUTULLI,
    "grimmory": GRIMMORY,
    "tmdb": TMDB,
    "fanart": FANART,
    "thetvdb": THETVDB,
    "hardcover": HARDCOVER,
    "igdb": IGDB,
    "searxng": SEARXNG,
    "authentik": AUTHENTIK,
    "maintainerr": MAINTAINERR,
    "tracearr": TRACEARR,
    "ollama": OLLAMA,
}


def transport(
    routes: Routes, scenario: Scenario, seen: list[httpx.Request] | None = None
) -> httpx.MockTransport:
    async def handle(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        if scenario == "down":
            raise httpx.ConnectError("connection refused", request=request)
        if scenario == "slow":
            await asyncio.sleep(5)
        if scenario == "auth_error":
            return httpx.Response(401, json={"error": "unauthorized"})
        if scenario == "rate_limited":  # issue 602: « too many requests », come back in 30 s
            return httpx.Response(429, json={"error": "slow down"}, headers={"retry-after": "30"})
        if scenario == "garbage":
            return httpx.Response(
                200, content=b"<html>login page</html>", headers={"content-type": "text/html"}
            )
        if request.url.path.endswith(
            ("/thumb", "/Images/Primary", "/poster.jpg", ".png", "/cover", "/audiobook-cover")
        ):
            return httpx.Response(200, content=b"\x89PNG-image")
        body = routes.get(request.url.path)
        if body is None:
            return httpx.Response(404, json={"error": "not found"})
        value = body(request) if callable(body) else body
        return httpx.Response(200, json=value)

    return httpx.MockTransport(handle)


def handle_for(
    key: str,
    scenario: Scenario = "ok",
    *,
    config: Mapping[str, Any] | None = None,
    seen: list[httpx.Request] | None = None,
    routes: Routes | None = None,
) -> ServiceHandle:
    base = f"http://{key}-{uuid4().hex[:6]}.lan:8080"
    secrets = SECRETS[key]
    http = ConnectorHttpClient(
        base,
        timeout_seconds=1,
        retries=0,
        secrets=secrets,
        transport=transport(routes or ROUTES[key], scenario, seen),
    )
    user = {"username": "portal"} if key in ("romm", "grimmory") else {}
    if key == "igdb":  # #368: its Twitch application's id
        user = {"client_id": "abcdef0123456789"}
    settings = {"base_url": base, **user, **(config or {})}
    return ServiceHandle(service_id=uuid4(), name=key, config=settings, secrets=secrets, http=http)


Factory = Callable[[], Any]
