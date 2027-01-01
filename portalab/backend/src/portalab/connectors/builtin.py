"""Connectors shipped with the portal (registered by the app at start; plugins may add more)."""

from portalab.capabilities.connector_sdk import Connector, ConnectorRegistry
from portalab.connectors.arr import RadarrConnector, SonarrConnector
from portalab.connectors.authentik import AuthentikConnector
from portalab.connectors.fanart import FanartConnector
from portalab.connectors.glances import GlancesConnector
from portalab.connectors.grimmory import GrimmoryConnector
from portalab.connectors.hardcover import HardcoverConnector
from portalab.connectors.igdb import IgdbConnector
from portalab.connectors.jellyfin import JellyfinConnector
from portalab.connectors.maintainerr import MaintainerrConnector
from portalab.connectors.ollama import OllamaConnector
from portalab.connectors.plex import PlexConnector
from portalab.connectors.romm import RommConnector
from portalab.connectors.searxng import SearxngConnector
from portalab.connectors.seerr import SeerrConnector
from portalab.connectors.subwave import SubwaveConnector
from portalab.connectors.tautulli import TautulliConnector
from portalab.connectors.thetvdb import TvdbConnector
from portalab.connectors.tmdb import TmdbConnector
from portalab.connectors.torrents import DelugeConnector, QBittorrentConnector
from portalab.connectors.tracearr import TracearrConnector
from portalab.connectors.unraid import UnraidConnector

OWNER = "core:connectors"


def builtin_connectors() -> list[Connector]:
    return [
        JellyfinConnector(),
        PlexConnector(),
        SeerrConnector(),
        RadarrConnector(),
        SonarrConnector(),
        RommConnector(),
        TautulliConnector(),
        GrimmoryConnector(),
        TmdbConnector(),
        FanartConnector(),  # issue 229: films' and series' artwork (the cards' borderless alternatives)
        SearxngConnector(),  # issue 229: images on the web (an actor's character, for the cards)
        TvdbConnector(),  # issue 231: each role's own image (the cards' characters, drawn ones too)
        HardcoverConnector(),  # issue 362: an author's books, a book series' volumes (Hardcover)
        IgdbConnector(),  # #368: a franchise's games and a game's sheet (IGDB)
        QBittorrentConnector(),
        DelugeConnector(),
        AuthentikConnector(),  # 027: the single sign-on — accounts and the groups opening each service
        GlancesConnector(),  # #49: a server's processor, memory, temperatures, disks, containers
        UnraidConnector(),  # #50: an Unraid server's array, disks, containers and updates
        MaintainerrConnector(),  # #57: the library's cleanup — what will be deleted, saving a title
        TracearrConnector(),  # issue 682: account sharing and unusual plays, a trust score per person
        OllamaConnector(),  # issue 169: language models on the local network — the assistant's
        SubwaveConnector(),  # issue 168: the homelab's radio — listen, what plays, ask for a song
    ]


def register_builtin(registry: ConnectorRegistry) -> None:
    for connector in builtin_connectors():
        if registry.get(connector.key) is None:
            registry.register(connector, owner=OWNER)
