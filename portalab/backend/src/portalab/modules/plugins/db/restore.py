"""Issue 570 — a plugin's rows from a restored backup: its tables do not exist in a new portal until the
plugin makes them (its role, its migrations), so the restore keeps their rows beside its package
(``<plugins>/restore/<key>/``). Once the plugin's migrations ran — turned on, or loaded at startup — they are
loaded into its tables (the referenced ones first), in one transaction, then forgotten. A table the plugin no
longer has, or with other columns, or already holding rows, is left as it is (and said in the logs)."""

import gzip
import json
import re
import shutil
from pathlib import Path
from typing import Any

from portalab.core.db import Database
from portalab.core.logging import get_logger

log = get_logger(__name__)
_NAME = re.compile(r"[a-z][a-z0-9_]{0,62}")


TABLES = "SELECT table_name FROM information_schema.tables WHERE table_schema = $1"
COLUMNS = "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2"
REFERENCES = """
    SELECT s.relname AS src, d.relname AS dst
      FROM pg_constraint k
      JOIN pg_class s ON s.oid = k.conrelid JOIN pg_class d ON d.oid = k.confrelid
      JOIN pg_namespace n ON n.oid = s.relnamespace
     WHERE k.contype = 'f' AND n.nspname = $1
"""
SEQUENCES = """
    SELECT s.oid::regclass::text AS seq, t.oid::regclass::text AS tbl, a.attname AS col
      FROM pg_class s
      JOIN pg_depend d ON d.objid = s.oid AND d.deptype IN ('a', 'i')
      JOIN pg_class t ON t.oid = d.refobjid
      JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE s.relkind = 'S' AND n.nspname = $1
"""


def pending_folder(root: Path, key: str) -> Path:
    return root / "restore" / key


def has_pending(root: Path, key: str) -> bool:
    return (pending_folder(root, key) / "pending.json").is_file()


def _ordered(tables: list[dict[str, Any]], references: list[tuple[str, str]]) -> list[dict[str, Any]]:
    """The referenced tables before the ones pointing at them (a cycle keeps the saved order)."""
    names = [t["table"] for t in tables]
    needs = {n: {dst for src, dst in references if src == n and dst != n and dst in names} for n in names}
    done: list[str] = []
    while len(done) < len(names):
        ready = [n for n in names if n not in done and needs[n] <= set(done)]
        done += ready or [next(n for n in names if n not in done)]
    by_name = {t["table"]: t for t in tables}
    return [by_name[n] for n in done]


def _left_out(key: str, table: str, why: str) -> None:
    log.warning(
        "restored plugin rows left out", extra={"fields": {"plugin": key, "table": table, "why": why}}
    )


async def _why_not(apg: Any, schema: str, table: dict[str, Any], present: set[str]) -> str | None:
    """Why the saved rows cannot go into the plugin's table now — ``None`` when they can."""
    name = table["table"]
    if name not in present:
        return "the plugin has no such table"
    columns = {r["column_name"] for r in await apg.fetch(COLUMNS, schema, name)}
    if not set(table["columns"]) <= columns:
        return "the table changed"
    holds = await apg.fetchval(f'SELECT EXISTS (SELECT 1 FROM "{schema}"."{name}")')  # noqa: S608  # nosec B608
    return "the table holds rows" if holds else None


async def bring_back(database: Database, schema: str, root: Path, key: str) -> int:
    """Load the rows waiting for the plugin ``key`` into its tables; answers how many rows came."""
    folder = pending_folder(root, key)
    spec = folder / "pending.json"
    if not spec.is_file() or not _NAME.fullmatch(schema):
        return 0
    saved = json.loads(spec.read_text(encoding="utf-8")).get("tables", [])
    tables = [t for t in saved if _NAME.fullmatch(str(t.get("table", "")))]
    loaded = 0
    async with database.engine.connect() as conn:
        apg: Any = (await conn.get_raw_connection()).driver_connection
        await conn.begin()
        present = {r["table_name"] for r in await apg.fetch(TABLES, schema)}
        references = [(r["src"], r["dst"]) for r in await apg.fetch(REFERENCES, schema)]
        for table in _ordered(tables, references):
            why = await _why_not(apg, schema, table, present)
            if why is not None:
                _left_out(key, table["table"], why)
                continue
            with gzip.open(folder / f"{table['table']}.csv.gz", "rb") as source:
                await apg.copy_to_table(
                    table["table"],
                    schema_name=schema,
                    source=source,
                    columns=table["columns"],
                    format="csv",
                    header=True,
                )
            loaded += int(table.get("rows", 0))
        for r in await apg.fetch(SEQUENCES, schema):
            highest = f'SELECT max("{r["col"]}") FROM {r["tbl"]}'  # noqa: S608 — names read from the catalog  # nosec B608
            await apg.execute(f"SELECT setval($1::regclass, COALESCE(({highest}), 0) + 1, false)", r["seq"])
        await conn.commit()
    shutil.rmtree(folder, ignore_errors=True)
    log.info("plugin rows restored", extra={"fields": {"plugin": key, "rows": loaded}})
    return loaded
