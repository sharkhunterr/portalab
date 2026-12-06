"""``tmdb`` connector: The Movie Database, a metadata provider (API v3).

* ``media.metadata``: what TMDB knows about a film or a series — tagline, overview, genres, release date,
  runtime, countries, languages, studios, budget, revenue, rating, certification, collection (saga),
  seasons and networks, keywords, cast and crew with their photos, poster and backdrop. Found by TMDB id,
  else by IMDb/TVDB id (``/find``), else by title and year. Text comes in the portal's language.
* Images (posters, backdrops, portraits) are fetched from TMDB's image server by the portal, cached, and
  served from the portal itself: members' browsers never call TMDB.
* ``media.charts`` (issue 549): its lists of films and series — trending, popular, timeless, a season's.
* ``service.health_probe``: an authenticated ``/3/configuration`` round trip.

Authentication: the *API Read Access Token* (v4, sent as a bearer) or the v3 *API key* (``api_key``
parameter) of https://www.themoviedb.org/settings/api.
"""

import re
from collections.abc import Mapping, Sequence
from typing import Any

from pydantic import BaseModel, Field

from portalab.capabilities.connector_http import ConnectorHttpClient, ConnectorHttpError
from portalab.capabilities.connector_sdk import CapabilityBinding, ServiceHandle
from portalab.capabilities.health import HEALTH_PROBE
from portalab.capabilities.media import (
    CHARTS,
    EXTRAS,
    METADATA,
    PEOPLE,
    YOUTUBE_ID,
    ExtraImage,
    ExtraVideo,
    ExtraVideoKind,
    MediaExtras,
    MetadataPerson,
    MetadataRecord,
    PersonCredit,
    PersonRecord,
    RoleImage,
)
from portalab.capabilities.results import InvalidPayload
from portalab.connectors.http_base import BaseConfig, HttpConnector, _Probe, binding
from portalab.connectors.tmdb.charts import TmdbCharts
from portalab.connectors.tmdb.people import IMAGE_PATH, _year, image_ref, map_person, same_name

IMAGE_HOST = "https://image.tmdb.org"
SIZES = frozenset({"w92", "w154", "w185", "w300", "w342", "w500", "w780", "w1280", "h632", "original"})
CAST = 20
CREW_JOBS = ("Director", "Screenplay", "Writer", "Original Music Composer", "Producer", "Creator")


class TmdbConfig(BaseConfig):
    base_url: str = Field(
        default="https://api.themoviedb.org",
        min_length=8,
        max_length=512,
        pattern=r"^https?://[^\s/$.?#].[^\s]*$",
        title="Address",
        description="Leave https://api.themoviedb.org unless you use a proxy.",
    )
    language: str = Field(
        default="",
        max_length=16,
        pattern=r"^$|^[a-z]{2}(-[A-Z]{2})?$",
        title="Language",
        description="e.g. fr-FR; empty = the portal's language.",
    )


def _names(values: Any, key: str = "name") -> list[str]:
    return [str(v[key])[:120] for v in values or [] if isinstance(v, Mapping) and v.get(key)]


def _int(value: Any) -> int | None:
    return int(value) if isinstance(value, int | float) and value > 0 else None


def _certification(document: Mapping[str, Any], country: str) -> str | None:
    for result in (document.get("release_dates") or {}).get("results") or []:
        if result.get("iso_3166_1") == country:
            for release in result.get("release_dates") or []:
                if release.get("certification"):
                    return str(release["certification"])[:16]
    for result in (document.get("content_ratings") or {}).get("results") or []:
        if result.get("iso_3166_1") == country and result.get("rating"):
            return str(result["rating"])[:16]
    return None


RATING_COUNTRIES = ("FR", "US", "GB", "DE")  # 032: a child's limit holds to the strictest of them


RELEASE_TYPES = {1: "premiere", 2: "cinema_limited", 3: "cinema", 4: "digital", 5: "physical", 6: "tv"}
# issue 478: the countries whose releases are kept — those an administrator may also hold profiles to
RELEASE_COUNTRIES = ("FR", "DE", "GB", "US", "ES", "IT", "BE", "CH", "NL", "CA", "AU")


def _releases(document: Mapping[str, Any], country: str) -> list[dict[str, Any]]:
    """Issue 478: every rated release of the portal's country and the main ones — a film's (TMDB's release
    types: the cinema, the TV, a platform…), a series' (its rating, for the TV) — with its note and the
    descriptors given with its rating."""
    wanted = set(dict.fromkeys((country, *RATING_COUNTRIES, *RELEASE_COUNTRIES)))
    out: list[dict[str, Any]] = []
    for result in (document.get("release_dates") or {}).get("results") or []:
        if result.get("iso_3166_1") not in wanted:
            continue
        for release in result.get("release_dates") or []:
            if not release.get("certification"):
                continue
            out.append(
                {
                    "country": str(result["iso_3166_1"]),
                    "type": RELEASE_TYPES.get(release.get("type"), "cinema"),
                    "certification": str(release["certification"])[:16],
                    "note": str(release.get("note") or "")[:80] or None,
                    "descriptors": [str(d)[:40] for d in release.get("descriptors") or []][:8],
                    "date": str(release.get("release_date") or "")[:10] or None,
                }
            )
    for result in (document.get("content_ratings") or {}).get("results") or []:
        if result.get("iso_3166_1") in wanted and result.get("rating"):
            out.append(
                {
                    "country": str(result["iso_3166_1"]),
                    "type": "tv",
                    "certification": str(result["rating"])[:16],
                    "note": None,
                    "descriptors": [str(d)[:40] for d in result.get("descriptors") or []][:8],
                    "date": None,
                }
            )
    return out[:80]


def _certifications(document: Mapping[str, Any], country: str) -> dict[str, str]:
    """032: the age ratings of the main countries (and the portal's), as TMDB knows them."""
    found = {c: r for c in dict.fromkeys((country, *RATING_COUNTRIES)) if (r := _certification(document, c))}
    return dict(sorted(found.items()))


def map_document(document: Mapping[str, Any], kind: str, country: str = "FR") -> MetadataRecord:
    """A TMDB movie or tv document (with ``credits``, ``keywords``, ``external_ids``…) as a record."""
    series = kind != "movie"
    external = document.get("external_ids") or {}
    ids = {"tmdb": str(document["id"])}
    imdb = document.get("imdb_id") or external.get("imdb_id")
    if imdb:
        ids["imdb"] = str(imdb)
    if external.get("tvdb_id"):
        ids["tvdb"] = str(external["tvdb_id"])
    credits = document.get("aggregate_credits") or document.get("credits") or {}
    people: list[MetadataPerson] = []
    for person in (credits.get("cast") or [])[:CAST]:
        role = person.get("character") or next(
            (r.get("character") for r in person.get("roles") or [] if r.get("character")), None
        )
        people.append(
            MetadataPerson(
                name=str(person.get("name") or "?")[:120],
                role=str(role)[:120] if role else None,
                department="cast",
                image=image_ref(person.get("profile_path")),
                ids={"tmdb": str(person["id"])} if person.get("id") else {},
            )
        )
    for creator in document.get("created_by") or []:
        people.append(
            MetadataPerson(
                name=str(creator.get("name") or "?")[:120],
                role="Creator",
                department="creator",
                image=image_ref(creator.get("profile_path")),
                ids={"tmdb": str(creator["id"])} if creator.get("id") else {},
            )
        )
    seen: set[tuple[str, str]] = set()
    for member in credits.get("crew") or []:
        jobs = [member.get("job")] + [j.get("job") for j in member.get("jobs") or []]
        job = next((j for j in jobs if j in CREW_JOBS), None)
        name = member.get("name")
        if job and name and (name, job) not in seen:
            seen.add((name, job))
            people.append(
                MetadataPerson(
                    name=str(name)[:120],
                    role=job,
                    department=str(member.get("department") or "crew").lower()[:40],
                    image=image_ref(member.get("profile_path")),
                    ids={"tmdb": str(member["id"])} if member.get("id") else {},
                )
            )
    collection = document.get("belongs_to_collection")
    keywords = document.get("keywords") or {}
    runtime = document.get("runtime") or next(iter(document.get("episode_run_time") or []), None)
    return MetadataRecord(
        ids=ids,
        title=str(document.get("title") or document.get("name") or "?")[:500],
        original_title=document.get("original_title") or document.get("original_name"),
        tagline=document.get("tagline") or None,
        overview=document.get("overview") or None,
        genres=_names(document.get("genres")),
        release_date=document.get("release_date") or document.get("first_air_date") or None,
        runtime_min=_int(runtime),
        countries=[
            c.get("iso_3166_1") for c in document.get("production_countries") or [] if c.get("iso_3166_1")
        ]
        or list(document.get("origin_country") or []),
        languages=_names(document.get("spoken_languages"), "english_name")
        or ([document["original_language"]] if document.get("original_language") else []),
        studios=_names(document.get("production_companies"))[:10],
        budget=_int(document.get("budget")),
        revenue=_int(document.get("revenue")),
        vote_average=float(document["vote_average"]) if document.get("vote_average") else None,
        vote_count=_int(document.get("vote_count")),
        status=document.get("status") or None,
        certification=_certification(document, country),
        certifications=_certifications(document, country),
        releases=_releases(document, country),
        collection=(
            {
                "id": str(collection.get("id")),
                "name": collection.get("name"),
                "poster": image_ref(collection.get("poster_path")),
                "backdrop": image_ref(collection.get("backdrop_path")),
            }
            if isinstance(collection, Mapping)
            else None
        ),
        seasons=_int(document.get("number_of_seasons")) if series else None,
        episodes=_int(document.get("number_of_episodes")) if series else None,
        networks=_names(document.get("networks")) if series else [],
        poster=image_ref(document.get("poster_path")),
        backdrop=image_ref(document.get("backdrop_path")),
        people=people,
        keywords=_names(keywords.get("keywords") or keywords.get("results"))[:20],
        backdrops=_artwork(document, "backdrops", 12),
        posters=_artwork(document, "posters", 8),
    )


def _artwork(document: Mapping[str, Any], key: str, limit: int) -> list[str]:
    """027: the best-rated other images (textless backdrops first), without the main one."""
    images = (document.get("images") or {}).get(key) or []
    ranked = sorted(
        (i for i in images if isinstance(i, Mapping)),
        key=lambda i: (i.get("iso_639_1") is not None, -(i.get("vote_average") or 0)),
    )
    out: list[str] = []
    main = document.get("backdrop_path" if key == "backdrops" else "poster_path")
    for image in ranked:
        ref = image_ref(image.get("file_path"))
        if ref and ref != main and ref not in out:
            out.append(ref)
        if len(out) >= limit:
            break
    return out


# issue 465: TMDB's video types → the portal's kinds
VIDEO_KINDS: dict[str, ExtraVideoKind] = {
    "Trailer": "trailer",
    "Teaser": "teaser",
    "Featurette": "featurette",
    "Behind the Scenes": "behind_the_scenes",
    "Clip": "clip",
    "Bloopers": "bloopers",
}
EXTRA_VIDEOS = 30
EXTRA_IMAGES = 24


def map_extras(document: Mapping[str, Any]) -> MediaExtras:
    """Issue 465: a TMDB document's YouTube videos (its ``videos``) and backdrops (its ``images``)."""
    videos: list[ExtraVideo] = []
    for video in (document.get("videos") or {}).get("results") or []:
        if not isinstance(video, Mapping) or video.get("site") != "YouTube":
            continue
        key = str(video.get("key") or "")
        if not YOUTUBE_ID.fullmatch(key):
            continue
        language = video.get("iso_639_1")
        videos.append(
            ExtraVideo(
                site="youtube",
                key=key,
                name=str(video.get("name") or "")[:200],
                kind=VIDEO_KINDS.get(str(video.get("type") or ""), "other"),
                language=str(language)[:8] if language else None,
                official=bool(video.get("official")),
            )
        )
    images = [
        ExtraImage(kind="backdrop", ref=ref, lang=image.get("iso_639_1") or None)
        for image in sorted(
            (i for i in (document.get("images") or {}).get("backdrops") or [] if isinstance(i, Mapping)),
            key=lambda i: (i.get("iso_639_1") is not None, -(i.get("vote_average") or 0)),
        )
        if (ref := image_ref(image.get("file_path")))
    ]
    return MediaExtras(videos=videos[:EXTRA_VIDEOS], images=images[:EXTRA_IMAGES])


class TmdbConnector(HttpConnector):
    key = "tmdb"
    name = "TMDB (The Movie Database)"
    description = "Rich film and series details: backdrop, cast, saga, budget, box office, genres…"
    icon = "sparkles"
    category = "metadata"
    config_schema: type[BaseModel] = TmdbConfig
    secret_fields: frozenset[str] = frozenset({"api_key"})
    provides: Sequence[CapabilityBinding] = (
        binding(METADATA, driven=True),
        binding(PEOPLE),
        binding(EXTRAS),
        binding(CHARTS),
        binding(HEALTH_PROBE),
    )
    status_path = "/3/configuration"
    public_path = None

    def _v4(self, service: ServiceHandle) -> bool:
        return service.secrets.get("api_key", "").startswith("eyJ")  # a read access token is a JWT

    def auth_headers(self, service: ServiceHandle) -> dict[str, str]:
        if self._v4(service):
            return {"Authorization": f"Bearer {service.secrets.get('api_key', '')}"}
        return {}

    async def get_json(self, service: ServiceHandle, path: str, **params: Any) -> Any:
        if not self._v4(service):
            params["api_key"] = service.secrets.get("api_key", "")
        return await super().get_json(service, path, **params)

    def describe(self, status: Any) -> str:
        if not isinstance(status, Mapping) or "images" not in status:
            raise InvalidPayload("not the TMDB configuration")
        return "TMDB"

    def provider(self, capability: str, service: ServiceHandle) -> Any:
        if capability in (METADATA, PEOPLE):
            return _Metadata(self, service)
        if capability == EXTRAS:
            return _Extras(self, service)
        if capability == CHARTS:
            return TmdbCharts(self, service, _Metadata(self, service)._language)
        if capability == HEALTH_PROBE:
            return _Probe(self, service)
        return None


class _Metadata:
    def __init__(self, connector: TmdbConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service
        self.images = ConnectorHttpClient(
            IMAGE_HOST, timeout_seconds=15, max_response_bytes=8 * 1024 * 1024, retries=1
        )

    def _language(self, language: str) -> str:
        configured = str(self.service.config.get("language") or "")
        if configured:
            return configured
        if re.fullmatch(r"[a-z]{2}", language):
            return f"{language}-{language.upper()}" if language != "en" else "en-US"
        return language if re.fullmatch(r"[a-z]{2}-[A-Z]{2}", language) else "en-US"

    async def _document(self, kind: str, tmdb_id: str, language: str) -> Mapping[str, Any] | None:
        movie = kind == "movie"
        appended = (
            "credits,keywords,external_ids,release_dates,images"
            if movie
            else "aggregate_credits,keywords,external_ids,content_ratings,images"
        )
        document = await self.connector.get_json(
            self.service,
            f"/3/{'movie' if movie else 'tv'}/{int(tmdb_id)}",
            language=language,
            append_to_response=appended,
            include_image_language=f"{language.split('-')[0]},en,null" if language else "en,null",
        )
        return document if isinstance(document, Mapping) and document.get("id") else None

    async def _find(
        self, kind: str, ids: Mapping[str, str], title: str, year: int | None, language: str
    ) -> str | None:
        movie = kind == "movie"
        for scheme, source in (("imdb", "imdb_id"), ("tvdb", "tvdb_id")):
            value = ids.get(scheme)
            if value and re.fullmatch(r"[A-Za-z0-9]{1,20}", value):
                found = await self.connector.get_json(
                    self.service, f"/3/find/{value}", external_source=source, language=language
                )
                results = (found or {}).get("movie_results" if movie else "tv_results") or []
                if results:
                    return str(results[0]["id"])
        params: dict[str, Any] = {"query": title[:200], "language": language, "include_adult": "false"}
        if year:
            params["year" if movie else "first_air_date_year"] = year
        found = await self.connector.get_json(
            self.service, f"/3/search/{'movie' if movie else 'tv'}", **params
        )
        results = (found or {}).get("results") or []
        if not results and year:  # the year differs between sources sometimes: try without it
            params.pop("year", None)
            params.pop("first_air_date_year", None)
            found = await self.connector.get_json(
                self.service, f"/3/search/{'movie' if movie else 'tv'}", **params
            )
            results = (found or {}).get("results") or []
        return str(results[0]["id"]) if results else None

    async def lookup(
        self, kind: str, ids: Mapping[str, str], title: str, year: int | None, language: str
    ) -> MetadataRecord | None:
        if kind not in ("movie", "series"):
            return None
        lang = self._language(language)
        tmdb_id = ids.get("tmdb") if str(ids.get("tmdb") or "").isdigit() else None
        if tmdb_id is None:
            tmdb_id = await self._find(kind, ids, title, year, lang)
        if tmdb_id is None:
            return None
        document = await self._document(kind, tmdb_id, lang)
        if document is None:
            return None
        return map_document(document, kind, country=lang.split("-")[-1])

    async def person(self, name: str, ids: Mapping[str, str], language: str) -> PersonRecord | None:
        """#92: a person by their TMDB id, else by name — biography in the portal's language (else in
        English), every title of theirs."""
        lang = self._language(language)
        person_id = str(ids.get("tmdb") or "")
        if not person_id.isdigit():
            found = await self.connector.get_json(
                self.service, "/3/search/person", query=name[:200], language=lang, include_adult="false"
            )
            wanted = same_name(name)
            matches = [
                r
                for r in (found or {}).get("results") or []
                if isinstance(r, Mapping) and same_name(r.get("name")) == wanted
            ]
            if not matches:
                return None
            person_id = str(matches[0]["id"])
        document = await self.connector.get_json(
            self.service,
            f"/3/person/{int(person_id)}",
            language=lang,
            append_to_response="combined_credits,external_ids",
        )
        if not isinstance(document, Mapping) or not document.get("id"):
            return None
        if not document.get("biography") and not lang.startswith("en"):
            english = await self.connector.get_json(
                self.service, f"/3/person/{int(person_id)}", language="en-US"
            )
            if isinstance(english, Mapping) and english.get("biography"):
                document = {**document, "biography": english["biography"]}
        return map_person(document)

    async def saga(self, collection_id: str, language: str) -> list[PersonCredit] | None:
        """Issue 361: the films of a saga (TMDB's « collection »), in the portal's language — each as a
        filmography's title, for the saga's page; ``None`` when TMDB does not know it."""
        if not str(collection_id).isdigit():
            return None
        document = await self.connector.get_json(
            self.service, f"/3/collection/{int(collection_id)}", language=self._language(language)
        )
        if not isinstance(document, Mapping) or not document.get("id"):
            return None
        return [
            PersonCredit(
                tmdb_id=str(part["id"]),
                kind="movie",
                title=str(part.get("title") or part.get("original_title") or "")[:300],
                year=_year(part.get("release_date")),
                department="saga",
                poster=image_ref(part.get("poster_path")),
                popularity=float(part.get("popularity") or 0),
                vote_average=float(part["vote_average"]) if part.get("vote_average") else None,
                vote_count=int(part.get("vote_count") or 0),
            )
            for part in document.get("parts") or []
            if isinstance(part, Mapping) and part.get("id") and (part.get("media_type") or "movie") == "movie"
        ]

    async def role_images(self, person_id: str, pages: int = 2) -> list[RoleImage]:
        """Issue 229: the images a person is tagged in (stills, backdrops, posters), each with the film or
        series it comes from — their characters, for the cards."""
        if not str(person_id).isdigit():
            return []
        out: list[RoleImage] = []
        for page in range(1, pages + 1):
            found = await self.connector.get_json(
                self.service, f"/3/person/{int(person_id)}/tagged_images", page=page
            )
            for item in (found or {}).get("results") or []:
                media = item.get("media") if isinstance(item, Mapping) else None
                ref = image_ref(item.get("file_path")) if isinstance(item, Mapping) else None
                if not isinstance(media, Mapping) or not media.get("id") or not ref:
                    continue
                out.append(
                    RoleImage(
                        media_type=str(item.get("media_type") or ""),
                        media_id=str(media["id"]),
                        image=ref,
                        image_type=str(item.get("image_type") or ""),
                        aspect=float(item.get("aspect_ratio") or 0),
                        votes=float(item.get("vote_average") or 0),
                    )
                )
            if page >= int((found or {}).get("total_pages") or 1):
                break
        return out

    async def portrait(self, ref: str, size: str) -> bytes:
        return await self.fetch_image(ref, size)

    async def fetch_image(self, ref: str, size: str) -> bytes:
        if not IMAGE_PATH.fullmatch(ref) or size not in SIZES:
            raise InvalidPayload("unexpected image reference")
        try:
            response = await self.images.get(f"/t/p/{size}{ref}")
        except ConnectorHttpError as exc:
            raise ConnectionError(str(exc)) from exc
        if response.status_code >= 400:
            raise ConnectionError(f"TMDB images answered HTTP {response.status_code}")
        return response.content


class _Extras(_Metadata):
    """Issue 465: a film's or a series' videos on YouTube and its backdrops, in the member's language first
    (then English, then without language)."""

    async def extras(
        self, kind: str, ids: Mapping[str, str], external_id: str | None, language: str
    ) -> MediaExtras:
        if kind not in ("movie", "series"):
            return MediaExtras()
        lang = self._language(language)
        tmdb_id = ids.get("tmdb") if str(ids.get("tmdb") or "").isdigit() else None
        if tmdb_id is None:
            tmdb_id = await self._by_ids(kind, ids, lang)
        if tmdb_id is None:
            return MediaExtras()
        short = lang.split("-")[0]
        document = await self.connector.get_json(
            self.service,
            f"/3/{'movie' if kind == 'movie' else 'tv'}/{int(tmdb_id)}",
            language=lang,
            append_to_response="videos,images",
            include_video_language=f"{short},en,null",
            include_image_language=f"null,{short},en",
        )
        return map_extras(document) if isinstance(document, Mapping) else MediaExtras()

    async def _by_ids(self, kind: str, ids: Mapping[str, str], language: str) -> str | None:
        for scheme, source in (("imdb", "imdb_id"), ("tvdb", "tvdb_id")):
            value = ids.get(scheme)
            if value and re.fullmatch(r"[A-Za-z0-9]{1,20}", value):
                found = await self.connector.get_json(
                    self.service, f"/3/find/{value}", external_source=source, language=language
                )
                results = (found or {}).get("movie_results" if kind == "movie" else "tv_results") or []
                if results:
                    return str(results[0]["id"])
        return None

    async def extra_image(self, ref: str, preview: bool = False) -> bytes:
        return await self.fetch_image(ref, "w300" if preview else "w1280")
