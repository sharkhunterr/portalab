# portalab Development Guidelines

Auto-generated from all feature plans. Last updated: 2026-11-21

## Active Technologies
- Backend: Python 3.12 · FastAPI · Pydantic 2 · SQLAlchemy 2 (async) + asyncpg · Alembic · httpx · uv · ruff · mypy · import-linter (001)
- Storage: PostgreSQL 16+ only, one schema per module (+ `plugin_<key>` schemas/roles), UUIDv7, `timestamptz` UTC, append-only tables via triggers; extensions `unaccent`, `pg_trgm`, `btree_gist`, optional `pgvector` (001, 008, 014)
- Jobs/events: PostgreSQL jobs + transactional outbox (`SKIP LOCKED`), event store and dedup owned by 007; SSE for live updates (001, 004, 007)
- Frontend: TypeScript 5.9 on Node 22 LTS · React 19 · Vite 7 · TanStack Query · React Router · Radix UI + Tailwind on CSS-variable tokens · react-intl · Recharts · Mermaid (strict) · Biome · Vitest · Playwright + axe (001, 004, 011, 017, 022, 026)
- Domain libraries: `argon2-cffi`, `Pillow` (002); `Babel`, `tzdata` (026); `markdown-it-py`, `nh3`, `diff-match-patch` (011); `aiosmtplib` (010); `jsonschema`, optional `mcp` (018, 019); `packaging` (023)
- Delivery: single Docker image (`serve` / `worker`) + PostgreSQL; GitLab CI stages validate/test/build/publish (001)
- Visual experience: `lucide-react` icons, self-hosted `@fontsource-variable/inter` + `plus-jakarta-sans`; theme schema v2 (layout/motion/sound profiles, families); dashboard `x`,`y` arrangement (`dashboard_0002`) (027)
- Visual packs: module `visuals` (schema `visuals`: packs, versions, elements, look claims, scene bindings), built-in packs in `packs/builtin/`, sandboxed pack scripts (opaque-origin iframe), CSS guard, `identity.security_blocks`; no new dependency (028)
- Watch parties: `modules/media/watchparty/` (pure rules, library reader, service), schema `media` tables `watch_parties`, `watch_party_members`, `watch_party_titles`, `watch_party_votes` (`media_0027`); no new dependency (033)

## Project Structure

```text
backend/src/portalab/{core, capabilities, modules, connectors, sdk, app}
backend/migrations/<schema>/versions/
backend/tests/{unit,integration,contract,security,migrations}/
frontend/src/{shell, design-system, i18n, features, api}
frontend/tests/{unit,a11y,e2e,nightly}/
plugins/{available,installed}/ · examples/plugins/
```

## Commands

```bash
# backend (Python 3.12, uv) — integration tests need PostgreSQL:
#   docker run -d --name portalab-test-pg --tmpfs /var/lib/postgresql/data:rw,size=2g \
#     -e POSTGRES_USER=portalab -e POSTGRES_PASSWORD=portalab_test -p 127.0.0.1:55432:5432 postgres:16-alpine \
#     -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=300   # disposable, in RAM
#   export PORTALAB_TEST_DATABASE_URL=postgresql://portalab:portalab_test@127.0.0.1:55432/postgres
cd backend && uv sync && uv run pytest -n auto --dist loadfile   # full suite in parallel (~1 min)
uv run pytest tests/<area>/<module>                              # targeted run while developing
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run lint-imports --config importlinter.ini
uv run portalab migrate | serve | worker | openapi -o openapi.json   # bootstrap settings via env/_FILE

# frontend (Node 22)
cd frontend && npm ci && npm run lint && npm run typecheck && npm test && npm run build
npm run gen:api && npm run check:api-drift   # after changing the API (backend/openapi.json)

# nightly regression matrix (issue 469): a fresh portal + demo data + every shop product, then Playwright over
# every interface, widget setting and look on phone/tablet/desktop — report in nightly-report/summary.md
cd frontend && npm run build && cd ../backend
DATABASE_URL=postgresql+asyncpg://portalab:portalab_test@127.0.0.1:55432/<empty db> sh tests/nightly/nightly.sh nightly-report [-- -g "interface vhs"]

# image + acceptance checks (docker)
docker build -f portalab/deploy/Dockerfile -t portalab .   # from the repository root
portalab/scripts/smoke.sh
```

## Code Style

Python 3.12 (backend); TypeScript 5.9 on Node 22 LTS (frontend toolchain): follow standard conventions; layers `core ← capabilities ← modules|connectors ← app`; plugins import only `portalab.sdk`.

## Recent Changes
- 033-watch-party-match: choosing a film or a series together by swiping (library titles only, unanimity or a majority, closes at the screening time); home in Media, a card in Games.
- 032-household-profiles built: profiles under a master account (« Who's there? », PINs), pooled economy (ledger mirror), child restrictions (features withheld, titles above an age hidden), access requests; `identity.household` capability.
- 028-visual-packs planned: every look as a pack (built-in included), six-step import workflow, pack navigations, booster scenes, pack widgets, no anonymous route but sign-in, persisted intrusion guard.

<!-- MANUAL ADDITIONS START -->
<!-- MANUAL ADDITIONS END -->
