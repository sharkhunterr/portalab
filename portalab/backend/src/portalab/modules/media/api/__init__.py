"""HTTP API of the media module (contracts/media-contracts.md)."""

from fastapi import APIRouter

from portalab.modules.media.api.apps import router as apps_router
from portalab.modules.media.api.board import router as board_router
from portalab.modules.media.api.books import router as books_router
from portalab.modules.media.api.charts import router as charts_router
from portalab.modules.media.api.collections import router as collections_router
from portalab.modules.media.api.connections import router as connections_router
from portalab.modules.media.api.extras import router as extras_router
from portalab.modules.media.api.feed import router as feed_router
from portalab.modules.media.api.livetv import router as livetv_router
from portalab.modules.media.api.lookups import router as lookups_router
from portalab.modules.media.api.measures import router as measures_router
from portalab.modules.media.api.people import router as people_router
from portalab.modules.media.api.player import router as player_router
from portalab.modules.media.api.radio import router as radio_router
from portalab.modules.media.api.reviews import router as reviews_router
from portalab.modules.media.api.router import router
from portalab.modules.media.api.taste import router as taste_router
from portalab.modules.media.api.watchparty import router as watchparty_router


def routers() -> list[APIRouter]:
    return [
        player_router,
        books_router,
        people_router,
        collections_router,
        extras_router,  # issue 465
        charts_router,  # issue 549
        apps_router,  # issue 548
        livetv_router,  # issue 553
        lookups_router,  # issue 625
        radio_router,
        taste_router,
        watchparty_router,  # spec 033
        reviews_router,
        feed_router,
        board_router,  # issue 671
        connections_router,  # issue 682
        measures_router,  # issue 684
        router,
    ]
