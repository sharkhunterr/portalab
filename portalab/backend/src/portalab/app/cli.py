"""Command-line entrypoints: ``serve``, ``worker``, ``migrate``, ``openapi`` (research R14).

Migrations are an explicit step (``portalab migrate``); ``serve`` and ``worker`` never migrate implicitly.
"""

import argparse
import asyncio
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from portalab.core.logging import configure_logging, get_logger
from portalab.core.settings import SettingsError, load_settings

log = get_logger("portalab.cli")


def _cmd_serve(_: argparse.Namespace) -> int:
    import uvicorn

    from portalab.app.main import create_app

    settings = load_settings()
    configure_logging(settings.log_level)
    app = create_app(settings)
    uvicorn.run(
        app,
        host=settings.bind_host,
        port=settings.bind_port,
        log_config=None,
        access_log=False,  # one structured, correlated line per request is logged by the app
        proxy_headers=True,
        forwarded_allow_ips=list(settings.trusted_proxies),  # 028: only these proxies say who the client is
    )
    return 0


def _cmd_worker(_: argparse.Namespace) -> int:
    from portalab.app.worker import run_worker

    settings = load_settings()
    configure_logging(settings.log_level)
    asyncio.run(run_worker(settings))
    return 0


def _cmd_migrate(args: argparse.Namespace) -> int:
    from portalab.app.migrations import upgrade

    settings = load_settings()
    configure_logging(settings.log_level)
    if args.status:
        return asyncio.run(_migration_status(settings.database_url.reveal()))
    upgrade(settings.database_url.reveal(), args.revision)
    log.info("migrations applied", extra={"fields": {"revision": args.revision}})
    if args.revision == "heads":
        created = asyncio.run(_sync_permission_catalog(settings.database_url.reveal()))
        log.info("permission catalog synchronised", extra={"fields": {"created": created}})
        packs = asyncio.run(_sync_builtin_packs(dry_run=False))
        log.info("built-in visual packs synchronised", extra={"fields": {"report": packs}})
    return 0


async def _sync_builtin_packs(*, dry_run: bool) -> list[str]:
    """028: Portalab's own visual packs follow the release (the first time, what exists is adopted)."""
    from portalab.app.composition import import_all_models
    from portalab.app.wiring import wire_platform
    from portalab.capabilities.catalog import new_registry
    from portalab.capabilities.visuals import builtin_root
    from portalab.core.db import Database
    from portalab.modules.visuals.builtin import BuiltinSync

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    try:
        platform = wire_platform(
            database, data_dir=settings.data_dir, capabilities=new_registry(), secret_key=settings.secret_key
        )
        assert platform.visuals is not None
        report = await BuiltinSync(platform.visuals.packs, builtin_root()).run(dry_run=dry_run)
        return report.lines()
    finally:
        await database.dispose()


def _cmd_visuals(args: argparse.Namespace) -> int:
    """028: Portalab's own packs synchronised, or a pack analysed offline (the portal's own analysis)."""
    configure_logging(load_settings().log_level if args.visuals_command == "builtin" else "WARNING")
    if args.visuals_command == "builtin":
        for line in asyncio.run(_sync_builtin_packs(dry_run=args.dry_run)):
            sys.stdout.write(f"{line}\n")
        return 0
    from portalab.modules.ui.interfaces import PackInterfaces
    from portalab.modules.visuals.cli import analyse_command

    # UI's own validation of interface definitions (no theme registry is needed to validate one)
    return analyse_command(Path(args.path), as_json=args.json, interfaces=PackInterfaces(None))  # type: ignore[arg-type]


async def _sync_permission_catalog(url: str) -> int:
    from portalab.app.composition import import_all_models
    from portalab.core.db import Database
    from portalab.modules.authz.catalog import core_permissions  # noqa: F401 — declares the core catalog
    from portalab.modules.authz.catalog.sync import CatalogSync

    import_all_models()
    database = Database.from_url(url)
    try:
        return await CatalogSync(database).sync()
    finally:
        await database.dispose()


async def _migration_status(url: str) -> int:
    from portalab.app.migrations import current_heads, expected_heads
    from portalab.core.db import Database

    database = Database.from_url(url)
    try:
        current = await current_heads(database)
    finally:
        await database.dispose()
    expected = expected_heads(url)
    sys.stdout.write(f"current={sorted(current)}\nexpected={sorted(expected)}\n")
    up_to_date = current == expected
    sys.stdout.write("up to date\n" if up_to_date else "migrations pending: run `portalab migrate`\n")
    return 0 if up_to_date else 1


def _cmd_backup(args: argparse.Namespace) -> int:
    from portalab.app.migrations import expected_heads
    from portalab.app.operations import OperationError, backup

    settings = load_settings()
    url = settings.database_url.reveal()
    try:
        folder = backup(
            url, settings.data_dir, Path(args.output), heads=expected_heads(url), pg_dump=args.pg_dump
        )
    except OperationError as exc:
        sys.stderr.write(f"backup failed: {exc}\n")
        return 5
    sys.stdout.write(f"backup written to {folder}\n")
    return 0


def _cmd_restore(args: argparse.Namespace) -> int:
    from portalab.app.operations import OperationError, restore

    if not args.yes:
        sys.stderr.write("restore replaces the database and DATA_DIR: re-run with --yes to confirm\n")
        return 2
    settings = load_settings()
    try:
        restore(
            settings.database_url.reveal(), settings.data_dir, Path(args.input), pg_restore=args.pg_restore
        )
    except (OperationError, OSError) as exc:
        sys.stderr.write(f"restore failed: {exc}\n")
        return 5
    sys.stdout.write("restore completed; run `portalab migrate` if the backup is older than this release\n")
    return 0


def _report(phase: str, done: int, total: int) -> None:
    sys.stderr.write(f"\r{phase} {done}/{total}   ")


async def _archive(args: argparse.Namespace, passphrase: str) -> int:
    """Issue 247: the portable, encrypted archive (the same as the administration's « Backups »)."""
    from portalab.app.backup_versions import SchemaVersions, portalab_version
    from portalab.app.composition import import_all_models
    from portalab.app.wiring import wire_platform
    from portalab.capabilities.catalog import new_registry
    from portalab.core.db import Database
    from portalab.modules.administration.backup import archive

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    capabilities = new_registry()
    try:
        platform = wire_platform(
            database, data_dir=settings.data_dir, capabilities=capabilities, secret_key=settings.secret_key
        )
        versions = SchemaVersions(database, settings.database_url.reveal())
        if args.archive_command == "create":
            site = str((await platform.ui.site.public()).get("name") or "Portalab")
            manifest = await archive.create(
                database,
                settings.data_dir,
                settings.secret_key,
                Path(args.output),
                passphrase,
                options=archive.Options(history=args.history, media=not args.no_media),
                heads=await versions.current(),
                site=site,
                portalab=portalab_version(),
                progress=_report,
            )
            sys.stdout.write(f"\narchive written: {len(manifest.tables)} tables, {manifest.counts}\n")
            return 0
        if not args.yes:
            sys.stderr.write("restore replaces this portal's data: re-run with --yes to confirm\n")
            return 2
        result = await archive.restore(
            database,
            settings.data_dir,
            settings.secret_key,
            Path(args.input),
            passphrase,
            capabilities=capabilities,
            versions=versions,
            progress=_report,
        )
        sys.stdout.write(f"\nrestored: {result}; restart the portal (serve and worker)\n")
        return 0
    except (archive.BackupError, ValueError) as exc:
        sys.stderr.write(f"\narchive failed: {exc}\n")
        return 5
    finally:
        await database.dispose()


def _cmd_archive(args: argparse.Namespace) -> int:
    configure_logging(load_settings().log_level)
    passphrase = Path(args.passphrase_file).read_text(encoding="utf-8").strip()
    return asyncio.run(_archive(args, passphrase))


def _cmd_openapi(args: argparse.Namespace) -> int:
    from portalab.app.main import create_app

    schema = create_app(migration_heads=set()).openapi()
    text = json.dumps(schema, indent=2, sort_keys=True) + "\n"
    if args.output == "-":
        sys.stdout.write(text)
    else:
        Path(args.output).write_text(text, encoding="utf-8")
    return 0


def _read_password(path: str | None) -> str:
    if path:
        return Path(path).read_text(encoding="utf-8").rstrip("\n")
    import getpass

    first = getpass.getpass("Admin password: ")
    if first != getpass.getpass("Repeat the password: "):
        raise ValueError("the passwords do not match")
    return first


async def _bootstrap_admin(args: argparse.Namespace, password: str) -> str:
    from portalab.app.composition import import_all_models
    from portalab.app.wiring import wire_platform
    from portalab.capabilities.catalog import new_registry
    from portalab.core.db import Database

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    try:
        platform = wire_platform(
            database, data_dir=settings.data_dir, capabilities=new_registry(), secret_key=settings.secret_key
        )
        await platform.refresh_config()
        module = platform.identity
        user_id = await module.bootstrap.create_first_admin(
            login=args.login, password=password, display_name=args.display_name, email=args.email
        )
        return str(user_id)
    finally:
        await database.dispose()


async def _reset_admin_password(args: argparse.Namespace, password: str) -> int:
    from portalab.app.composition import import_all_models
    from portalab.app.wiring import wire_platform
    from portalab.capabilities.catalog import new_registry
    from portalab.core.db import Database

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    try:
        platform = wire_platform(
            database, data_dir=settings.data_dir, capabilities=new_registry(), secret_key=settings.secret_key
        )
        await platform.refresh_config()
        return await platform.identity.passwords.reset_admin(args.login, password)
    finally:
        await database.dispose()


def _cmd_admin_reset_password(args: argparse.Namespace) -> int:
    """#559: a new password for the Admin who forgot theirs (operator command, on the server)."""
    from portalab.core.errors import PortalError

    configure_logging(load_settings().log_level)
    try:
        password = _read_password(args.password_file)
        signed_out = asyncio.run(_reset_admin_password(args, password))
    except (PortalError, ValueError, OSError) as exc:
        detail = exc.detail if isinstance(exc, PortalError) else str(exc)
        sys.stderr.write(f"admin reset-password refused: {detail}\n")
        return 3
    sys.stdout.write(f"Admin password changed; {signed_out} session(s) signed out.\n")
    return 0


def _cmd_admin_bootstrap(args: argparse.Namespace) -> int:
    """Create the sole Admin of a fresh portal (refuses when an Admin exists, research R13)."""
    from portalab.core.errors import PortalError

    configure_logging(load_settings().log_level)
    try:
        password = _read_password(args.password_file)
        user_id = asyncio.run(_bootstrap_admin(args, password))
    except (PortalError, ValueError, OSError) as exc:
        detail = exc.detail if isinstance(exc, PortalError) else str(exc)
        sys.stderr.write(f"admin bootstrap refused: {detail}\n")
        return 3
    sys.stdout.write(f"Admin account created: {user_id}\n")
    return 0


async def _demo_seed(args: argparse.Namespace) -> int:
    from portalab.app.composition import import_all_models
    from portalab.app.demo_seed import seed_demo
    from portalab.app.wiring import wire_platform
    from portalab.capabilities.catalog import new_registry
    from portalab.core.db import Database

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    try:
        platform = wire_platform(
            database, data_dir=settings.data_dir, capabilities=new_registry(), secret_key=settings.secret_key
        )
        await platform.refresh_config()
        users_file = Path(args.users_file) if args.users_file else None
        report = await seed_demo(platform, users_file=users_file)
    finally:
        await database.dispose()
    for step, status in report.steps.items():
        sys.stdout.write(f"{step}: {status}\n")
    if report.created_users:
        where = args.users_file or "(no file: reset their passwords to sign in)"
        sys.stdout.write(f"demo members created: {', '.join(report.created_users)}; credentials in {where}\n")
    return 0 if report.ok else 5


def _cmd_demo_seed(args: argparse.Namespace) -> int:
    """Fill the portal with demo data through the module services (idempotent)."""
    configure_logging(load_settings().log_level)
    return asyncio.run(_demo_seed(args))


async def _audit_verify(args: argparse.Namespace) -> int:
    from portalab.app.composition import import_all_models
    from portalab.core.db import Database
    from portalab.core.event_port import OutboxEventPublisher
    from portalab.modules.authz.audit.verify import verify

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    try:
        report = await verify(database, OutboxEventPublisher(), from_seq=args.from_seq, to_seq=args.to_seq)
    finally:
        await database.dispose()
    sys.stdout.write(f"checked={report.checked} pruned={report.pruned} failures={len(report.failures)}\n")
    for failure in report.failures:
        sys.stdout.write(f"FAIL {failure}\n")
    return 0 if report.ok else 4


def _cmd_audit_verify(args: argparse.Namespace) -> int:
    """Verify the audit hash chain (spec 021 T020); exit code 4 when tampering is detected."""
    configure_logging(load_settings().log_level)
    return asyncio.run(_audit_verify(args))


async def _economy_verify() -> int:
    from portalab.app.composition import import_all_models
    from portalab.core.db import Database
    from portalab.modules.gamification.verify.verifier import verify

    settings = load_settings()
    import_all_models()
    database = Database.from_url(settings.database_url.reveal())
    try:
        report = await verify(database)
    finally:
        await database.dispose()
    sys.stdout.write(f"checked={report.checked} drifts={len(report.drifts)}\n")
    for drift in report.drifts:
        sys.stdout.write(
            f"DRIFT user={drift.user_id} value={drift.value} ledger={drift.ledger} balance={drift.balance}\n"
        )
    return 0 if report.ok else 4


def _cmd_economy_verify(_: argparse.Namespace) -> int:
    """Recompute balances from the economy ledger (spec 013 T011); exit code 4 when they drift."""
    configure_logging(load_settings().log_level)
    return asyncio.run(_economy_verify())


def _cmd_i18n(args: argparse.Namespace) -> int:
    """Catalog tooling (spec 026 T010): check ICU validity and parity, extract used keys, pseudo-locales."""
    import json
    from pathlib import Path

    from portalab.modules.i18n.catalog.service import LOCALES_DIR
    from portalab.modules.i18n.tools.check import check, extract, pseudo

    locales = Path(args.locales) if args.locales else LOCALES_DIR
    if args.i18n_command == "check":
        problems = check(locales)
        for problem in problems:
            sys.stdout.write(f"{problem}\n")
        sys.stdout.write(f"i18n check: {len(problems)} problem(s)\n")
        return 1 if problems else 0
    if args.i18n_command == "extract":
        roots = [Path(p) for p in args.sources]
        found = {ns: sorted(keys) for ns, keys in extract(roots).items()}
        sys.stdout.write(json.dumps(found, indent=2, ensure_ascii=False) + "\n")
        return 0
    sys.stdout.write(json.dumps(pseudo(locales, args.code), indent=2, ensure_ascii=False) + "\n")
    return 0


async def _security_blocks(args: argparse.Namespace) -> int:
    from portalab.core.audit_port import AuditRecord
    from portalab.core.authz_port import Principal, ResourceRef
    from portalab.core.db import Database
    from portalab.modules.authz.audit.store import DatabaseAuditSink
    from portalab.modules.identity.guard.cli import lift_blocks, list_blocks

    settings = load_settings()
    database = Database.from_url(settings.database_url.reveal())

    async def audit(action: str, context: dict[str, Any]) -> None:
        await DatabaseAuditSink(database).record(
            None,
            AuditRecord(
                action=action,
                actor=Principal(channel="system"),
                resource=ResourceRef("security_block", str(context.get("target", "all"))),
                decision="allow",
                result="success",
                context=context,
                sensitive=True,
            ),
        )

    try:
        if args.action == "list":
            return await list_blocks(database)
        return await lift_blocks(database, args.target, everything=args.all, audit=audit)
    finally:
        await database.dispose()


def _cmd_security_blocks(args: argparse.Namespace) -> int:
    """028 (FR-040a): list or lift the intrusion guard's blocks from the server's console."""
    configure_logging(load_settings().log_level)
    return asyncio.run(_security_blocks(args))


async def _doctor(settings: Any) -> int:
    from portalab.app.doctor import database_checks, local_checks, render
    from portalab.core.db import Database

    checks = local_checks(Path(settings.data_dir) if settings.data_dir else None)
    try:
        database = Database.from_url(settings.database_url.reveal())
        try:
            checks += await database_checks(database)
        finally:
            await database.dispose()
    except Exception as error:  # the local checks stand alone
        checks.append(("database", "warn", f"not read ({type(error).__name__})"))
    text_out, code = render(checks)
    print(text_out)
    return code


def _cmd_doctor(args: argparse.Namespace) -> int:
    """030 (issue 144): how this deployment stands (user, read-only code, confinement, egress, plugins)."""
    return asyncio.run(_doctor(load_settings()))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="portalab", description="Portalab — personal extensible portal")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("serve", help="run the HTTP API").set_defaults(func=_cmd_serve)
    sub.add_parser("worker", help="run the background job worker").set_defaults(func=_cmd_worker)
    sub.add_parser("doctor", help="check how this deployment stands (changes nothing)").set_defaults(
        func=_cmd_doctor
    )
    migrate = sub.add_parser("migrate", help="apply database migrations")
    migrate.add_argument("revision", nargs="?", default="heads")
    migrate.add_argument("--status", action="store_true", help="only report whether migrations are pending")
    migrate.set_defaults(func=_cmd_migrate)
    admin = sub.add_parser("admin", help="administration commands").add_subparsers(
        dest="admin_command", required=True
    )
    bootstrap = admin.add_parser("bootstrap", help="create the sole Admin account of a fresh portal")
    bootstrap.add_argument("--login", required=True)
    bootstrap.add_argument("--display-name", default=None)
    bootstrap.add_argument("--email", default=None)
    bootstrap.add_argument(
        "--password-file", default=None, help="file containing the password (else prompted)"
    )
    bootstrap.set_defaults(func=_cmd_admin_bootstrap)
    reset = admin.add_parser("reset-password", help="set a new password for the Admin (forgotten)")
    reset.add_argument("--login", required=True, help="the Admin's login")
    reset.add_argument(
        "--password-file", default=None, help="file containing the new password (else prompted)"
    )
    reset.set_defaults(func=_cmd_admin_reset_password)
    audit = sub.add_parser("audit", help="audit log commands").add_subparsers(
        dest="audit_command", required=True
    )
    audit_verify = audit.add_parser("verify", help="verify the audit hash-chain checkpoints")
    audit_verify.add_argument("--from", dest="from_seq", type=int, default=None)
    audit_verify.add_argument("--to", dest="to_seq", type=int, default=None)
    audit_verify.set_defaults(func=_cmd_audit_verify)
    economy = sub.add_parser("economy", help="economy ledger commands").add_subparsers(
        dest="economy_command", required=True
    )
    economy.add_parser("verify", help="recompute balances from the ledger").set_defaults(
        func=_cmd_economy_verify
    )
    demo = sub.add_parser("demo", help="demo data for manual tests").add_subparsers(
        dest="demo_command", required=True
    )
    demo_seed = demo.add_parser("seed", help="fill the portal with demo data (idempotent)")
    demo_seed.add_argument(
        "--users-file", default=None, help="file receiving the demo members' generated credentials (0600)"
    )
    demo_seed.set_defaults(func=_cmd_demo_seed)
    from portalab.app.plugin_cli import add_parser as add_plugin_parser

    add_plugin_parser(sub)
    backup_cmd = sub.add_parser("backup", help="back up the database and DATA_DIR (operator command)")
    backup_cmd.add_argument("--output", required=True)
    backup_cmd.add_argument("--pg-dump", default=None)
    backup_cmd.set_defaults(func=_cmd_backup)
    restore_cmd = sub.add_parser("restore", help="restore a backup (replaces data; operator command)")
    restore_cmd.add_argument("--input", required=True)
    restore_cmd.add_argument("--pg-restore", default=None)
    restore_cmd.add_argument("--yes", action="store_true")
    restore_cmd.set_defaults(func=_cmd_restore)
    archive_cmd = sub.add_parser(
        "archive", help="portable encrypted archive of the portal (issue 247)"
    ).add_subparsers(dest="archive_command", required=True)
    archive_create = archive_cmd.add_parser("create", help="save the portal into an encrypted archive")
    archive_create.add_argument("--output", required=True)
    archive_create.add_argument("--passphrase-file", required=True)
    archive_create.add_argument("--history", action="store_true", help="with the technical history")
    archive_create.add_argument("--no-media", action="store_true", help="without the media images")
    archive_create.set_defaults(func=_cmd_archive)
    archive_restore = archive_cmd.add_parser("restore", help="bring an archive into this (new) portal")
    archive_restore.add_argument("--input", required=True)
    archive_restore.add_argument("--passphrase-file", required=True)
    archive_restore.add_argument("--yes", action="store_true")
    archive_restore.set_defaults(func=_cmd_archive)
    i18n = sub.add_parser("i18n", help="translation catalog tooling").add_subparsers(
        dest="i18n_command", required=True
    )
    for name, help_text in (
        ("check", "validate catalogs (ICU syntax, placeholder parity, missing/unused keys)"),
        ("extract", "list keys used in source files"),
        ("pseudo", "print a pseudo-locale catalog (en-XA, ar-XB)"),
    ):
        command = i18n.add_parser(name, help=help_text)
        command.add_argument("--locales", default=None)
        if name == "extract":
            command.add_argument("sources", nargs="+")
        if name == "pseudo":
            command.add_argument("--code", default="en-XA", choices=["en-XA", "ar-XB"])
        command.set_defaults(func=_cmd_i18n)
    visuals = sub.add_parser("visuals", help="visual packs (028)").add_subparsers(
        dest="visuals_command", required=True
    )
    sync = visuals.add_parser("builtin", help="synchronise Portalab's own packs (`builtin sync`)")
    sync.add_argument("action", choices=("sync",))
    sync.add_argument("--dry-run", action="store_true", help="say what would change, change nothing")
    sync.set_defaults(func=_cmd_visuals)
    analyse = visuals.add_parser("analyse", help="analyse a pack (a folder or a .zip) as the portal would")
    analyse.add_argument("path")
    analyse.add_argument("--json", action="store_true", help="the report as JSON")
    analyse.set_defaults(func=_cmd_visuals)
    security = sub.add_parser("security", help="security commands (operator)").add_subparsers(
        dest="security_command", required=True
    )
    blocks = security.add_parser("blocks", help="the intrusion guard's blocks: list or lift them")
    blocks.add_argument("action", choices=("list", "lift"))
    blocks.add_argument("target", nargs="?", help="a block's id, a login, a user id or an address")
    blocks.add_argument("--all", action="store_true", help="lift every block in force")
    blocks.set_defaults(func=_cmd_security_blocks)
    openapi = sub.add_parser("openapi", help="export the OpenAPI schema")
    openapi.add_argument("--output", "-o", default="-")
    openapi.set_defaults(func=_cmd_openapi)
    from portalab.app.ops_cli import add_parsers as add_ops_parsers

    add_ops_parsers(sub, admin, archive_cmd)  # issues 560 to 564: the operator console
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return int(args.func(args))
    except SettingsError as exc:
        sys.stderr.write(f"configuration error: {exc}\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
