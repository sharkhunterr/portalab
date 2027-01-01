"""Issue 681: the portal started before its database (a host that restarts its containers one by one): once
the database answers, the process has its settings and its services, without another restart."""

import asyncio
import contextlib
import json
import socket
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.engine import make_url

from portalab.app import startup
from portalab.app.main import create_app
from portalab.capabilities.media.playing import PLAYED_DETAILS
from portalab.core.db import Database
from portalab.core.ids import new_id
from portalab.core.secrets import SecretValue
from portalab.core.settings import BootstrapSettings


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    with contextlib.suppress(OSError, asyncio.CancelledError):
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    writer.close()


@asynccontextmanager
async def _relay(port: int, host: str, target: int) -> AsyncIterator[None]:
    """The database « started »: what comes to this port goes to the real one."""

    async def serve(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        there, back = await asyncio.open_connection(host, target)
        await asyncio.gather(_pipe(reader, back), _pipe(there, writer))

    server = await asyncio.start_server(serve, "127.0.0.1", port)
    try:
        yield
    finally:
        server.close()


async def test_the_services_and_settings_come_with_the_database(
    database: Database, migrated_db_url: str, heads: set[str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(startup, "RETRY_SECONDS", 0.05)
    service = new_id()
    async with database.unit_of_work() as uow:
        await uow.session.execute(
            text(
                "INSERT INTO connectors.services (id, connector_key, name, config, credentials, state,"
                " state_seq, state_changed_at, created_at, updated_at) VALUES (:id, 'tautulli', 'Tautulli',"
                " CAST(:config AS jsonb), '{}', 'enabled', 1, now(), now(), now())"
            ),
            {"id": service, "config": json.dumps({"base_url": "http://tautulli.lan"})},
        )
    real, port = make_url(migrated_db_url), _free_port()
    late = real.set(host="127.0.0.1", port=port).render_as_string(hide_password=False)
    settings = BootstrapSettings(SecretValue(late), b"k" * 48, data_dir=tmp_path)
    app = create_app(settings, migration_heads=heads, static_dir=None)
    async with app.router.lifespan_context(app):  # it starts, and serves, without its database
        platform = app.state.platform
        assert app.state.capabilities.system_providers(PLAYED_DETAILS) == []
        defaults = platform.identity.ctx.config
        async with _relay(port, str(real.host), int(real.port or 5432)):
            async with asyncio.timeout(20):
                while not app.state.capabilities.system_providers(PLAYED_DETAILS):  # noqa: ASYNC110
                    await asyncio.sleep(0.05)
            [provider] = app.state.capabilities.system_providers(PLAYED_DETAILS)
            assert provider.instance_ref == str(service)
            assert (
                platform.identity.ctx.config is not defaults
            )  # the stored settings replaced the code's defaults
            await app.state.database.dispose()
