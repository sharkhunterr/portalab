"""Issue 570 — a plugin's rows in a restored backup: kept beside its package while its tables do not exist,
then loaded once the plugin made them (the referenced tables first, the sequences moved on), then forgotten;
a table the plugin no longer has is left out."""

import csv
import gzip
import io
import json
from pathlib import Path

import pytest
from sqlalchemy import text

from portalab.core.db import Database
from portalab.modules.administration.backup.archive import _keep_plugin_rows
from portalab.modules.plugins.db.restore import bring_back, has_pending

pytestmark = pytest.mark.integration


def gz_csv(path: Path, header: list[str], rows: list[list[object]]) -> None:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    writer.writerows(rows)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(buffer.getvalue().encode()))


def test_the_restore_keeps_a_plugin_rows_beside_its_package(tmp_path: Path) -> None:
    tables = tmp_path / "tables"
    gz_csv(tables / "plugin_forum.topics.csv.gz", ["id", "title"], [[1, "Hello"]])
    gz_csv(tables / "plugin_forum.portalab_migrations.csv.gz", ["version"], [["0001"]])
    gz_csv(tables / "plugin_forum.posts.csv.gz", ["id"], [])
    manifest = {
        "tables": [
            {"name": "plugin_forum.topics", "columns": ["id", "title"], "rows": 1},
            {"name": "plugin_forum.portalab_migrations", "columns": ["version"], "rows": 1},
            {"name": "plugin_forum.posts", "columns": ["id"], "rows": 0},
            {"name": "media.objects", "columns": ["id"], "rows": 5},
        ]
    }
    skipped = [t["name"] for t in manifest["tables"]]
    plugins = tmp_path / "plugins"
    assert _keep_plugin_rows(tables, plugins, manifest, skipped) == ["forum"]
    assert has_pending(plugins, "forum")
    pending = json.loads((plugins / "restore" / "forum" / "pending.json").read_text())
    assert pending == {"tables": [{"table": "topics", "columns": ["id", "title"], "rows": 1}]}


async def test_the_plugin_takes_its_rows_once_its_tables_exist(database: Database, tmp_path: Path) -> None:
    async with database.unit_of_work() as uow:
        for statement in (
            "CREATE SCHEMA plugin_demo",
            "CREATE TABLE plugin_demo.topics (id serial PRIMARY KEY, title text NOT NULL)",
            "CREATE TABLE plugin_demo.posts (id serial PRIMARY KEY, topic_id int NOT NULL "
            "REFERENCES plugin_demo.topics (id), body text)",
        ):
            await uow.session.execute(text(statement))
    folder = tmp_path / "plugins" / "restore" / "demo"
    gz_csv(folder / "posts.csv.gz", ["id", "topic_id", "body"], [[1, 2, "First"], [2, 2, "Second"]])
    gz_csv(folder / "topics.csv.gz", ["id", "title"], [[1, "One"], [2, "Two"]])
    gz_csv(folder / "gone.csv.gz", ["id"], [[1]])
    (folder / "pending.json").write_text(
        json.dumps(
            {
                "tables": [  # the posts first, as saved: they point at the topics
                    {"table": "posts", "columns": ["id", "topic_id", "body"], "rows": 2},
                    {"table": "topics", "columns": ["id", "title"], "rows": 2},
                    {"table": "gone", "columns": ["id"], "rows": 1},
                ]
            }
        )
    )
    assert await bring_back(database, "plugin_demo", tmp_path / "plugins", "demo") == 4
    assert not folder.exists()
    async with database.unit_of_work() as uow:
        assert await uow.session.scalar(text("SELECT count(*) FROM plugin_demo.posts")) == 2
        insert = "INSERT INTO plugin_demo.topics (title) VALUES ('Three') RETURNING id"
        new = await uow.session.scalar(text(insert))
    assert new == 3  # the sequence moved past the restored rows
    assert await bring_back(database, "plugin_demo", tmp_path / "plugins", "demo") == 0  # nothing left
