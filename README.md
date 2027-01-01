<p align="center">
  <img src="assets/banner.jpg" alt="Portalab — the self-hosted portal for your community, on your own server" width="100%">
</p>

<p align="center">
  <a href="https://github.com/sharkhunterr/portalab/releases"><img alt="Release" src="https://img.shields.io/github/v/release/sharkhunterr/portalab?style=flat-square&color=3a55d0&labelColor=161b2b"></a>
  <a href="https://hub.docker.com/r/sharkhunterr/portalab"><img alt="Docker pulls" src="https://img.shields.io/docker/pulls/sharkhunterr/portalab?style=flat-square&color=7f9cff&labelColor=161b2b"></a>
  <img alt="Python 3.12" src="https://img.shields.io/badge/python-3.12-7f9cff?style=flat-square&labelColor=161b2b">
  <img alt="React 19" src="https://img.shields.io/badge/react-19-7f9cff?style=flat-square&labelColor=161b2b">
  <img alt="PostgreSQL 16" src="https://img.shields.io/badge/postgresql-16-7f9cff?style=flat-square&labelColor=161b2b">
</p>

<h3 align="center">The front door of your homelab.<br>Watch, read, listen, ask, play and talk — in one place your members love to open.</h3>

<p align="center">
  <a href="#what-your-members-get">Features</a> ·
  <a href="#connects-to-your-stack">Integrations</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="#the-story-behind-portalab">The story</a> ·
  <a href="GITHUB_RELEASES.md">Release notes</a>
</p>

<p align="center">
  <img src="assets/screenshots/home.jpg" alt="Portalab's home: each member's own dashboard — what to continue, what is new, the services' state, the wheel of the day, the calendar" width="100%">
</p>

Your friends and family already use your Plex, your Seerr, your book library and your game shelf — through
a dozen apps and a group chat full of *"is my film there yet?"*. **Portalab puts all of it behind one
door**: one catalog for every service, requests that explain themselves, a player, a reader and a radio in
the browser, retro games that play right in the page, statistics of everything they watched, read and
heard, **a profile for each person at home** with the rules a parent sets, a wiki, news and support — and,
for those who want it, a whole game on top: levels, quests, collectible cards cut from your own library and a
shop to spend what they earn.

It runs on your server from **one Docker image and a PostgreSQL database**. Nothing leaves your network
unless you connect it yourself, and **every feature is set by the administrator** — turned on, tuned,
priced or switched off.

---

## What your members get

### A home page that shows everything at a glance

<table>
  <tr>
    <td width="70%"><img src="assets/screenshots/home.jpg" alt="The home dashboard: continue, since your last visit, why not tonight, the wheel, the calendar"></td>
    <td width="30%"><img src="assets/screenshots/phone-home.jpg" alt="The same home on a phone"></td>
  </tr>
</table>

Portalab opens on **a dashboard each member builds for themselves**: what to continue, what arrived since
the last visit, a title for tonight, whether every service is up, the wheel of the day, the calendar,
the radio, requests, quests, statistics, the leaderboard… **Add, arrange and resize widgets** — on the
desktop and on the phone, each with its own layout — or keep the one the administrator prepared. It is the
front page of your homelab: one look, and members know what is new, what works and what to watch next.

### Everything on the media server, in one place

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/media.jpg" alt="The media home: the radio live, what was just added, what is coming"></td>
    <td width="50%"><img src="assets/screenshots/catalog.jpg" alt="The catalog: every film, series, book, audiobook and game, with filters"></td>
  </tr>
</table>

- **One catalog for every service.** Films, series, music, books, comics, audiobooks and retro games from
  Plex, Jellyfin, Sonarr, Radarr, Grimmory and RomM merge into **one page per title** — available, coming,
  requested or leaving soon (Maintainerr), with the cast, the artwork, the quality of each copy and the
  community's verdict.
- **Ask from Portalab.** Search any film or series, see if it is already there, and request it in one
  click within your quota (Overseerr / Jellyseerr behind the scenes).
- **Watch, read and listen without leaving the portal.** A video player with subtitles and Chromecast, a
  reader for EPUB, PDF and comics, an audiobook player that remembers where you stopped — on any device.
- **Play the retro games in the browser.** The RomM library's games start in the page, with RomM's cores,
  gamepads and Flash; each member's (and each profile's) saves and save states are kept, and copied to RomM.
- **Age ratings that mean something where you live.** Every title shows its rating in your portal's country
  — and, without one, the strictest of the others — and the catalog filters by what each member may watch.
- **The radio.** The station's live stream (SUB/WAVE) in a player that follows you from page to page; see
  what plays, and ask the DJ for a song.
- **My taste.** Like, dislike or keep for later, and get recommendations drawn from what you actually watch.

### "Why is the film I asked for still not on Plex?" — answered

<p align="center">
  <img src="assets/screenshots/request-journey.jpg" alt="Where a request stands: requested, approved, released, searched, downloading, imported, available" width="100%">
</p>

Every request is followed **from the ask to the screen**: approved, released or not yet, searched,
downloading (with the torrent's real progress and why it stalls), imported, available. Each step says what
it waits for in plain words — and the assistant can explain it too. *My requests* gathers them all, with
what became of them.

### Your statistics, beautifully

<table>
  <tr>
    <td width="66%"><img src="assets/screenshots/statistics.jpg" alt="Statistics: time spent, plays, titles, active days, activity over time"></td>
    <td width="34%"><img src="assets/screenshots/phone-statistics.jpg" alt="Statistics on a phone"></td>
  </tr>
</table>

Time spent, plays, favourite titles, habits by hour and weekday, genres, actors, decades, devices and
streaming quality — **films, series, live TV, music, books, audiobooks, the radio and games**, each tab
shown only when a service of yours feeds it. Yours, or the whole server's (anonymous for members), over
any period, plus a yearly recap.

### One account, a whole household

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/household-picker.jpg" alt="Who's there? — each person sharing the account picks their profile, a PIN on the protected ones"></td>
    <td width="50%"><img src="assets/screenshots/household.jpg" alt="The family dashboard: what each member watched, read and played lately, their time, sittings and streak"></td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/household-schedule.jpg" alt="Screen time as an agenda: spans for each day, what counts, the time left right now"></td>
    <td width="50%"><img src="assets/screenshots/household-profiles.jpg" alt="Profiles: the household's economy, each profile's figures, age limit and quick screen-time buttons"></td>
  </tr>
</table>

A shared Plex account often has a family behind it. A member **makes a household** — in their welcome, or
later from their account page — and creates **a profile for each person**: their own home, recommendations,
quests, streak and *Continue*, picked on **« Who's there? »**, each behind a PIN if they want.

- **The rules are the parent's.** An age limit (fixed, or growing with a birth date), any genre or title
  kept out, titles above the age hidden or shown locked, the shop, requests, the assistant or the community
  switched off — and a locked title can be **asked for**, allowed for good or for a day.
- **Screen time like an agenda.** A week of spans, each open or with its own time, a maximum per day, the
  media only or every minute on the portal, and **more time** or **no limits for a while** in two taps.
- **The household's economy, the master's choice.** A **common pot** (each profile's gains also land on the
  master's account, which stands for the household) or **separate profiles** with wallets of their own, in
  the community publicly or anonymously.
- **A family dashboard** with what each member watched, read and played — and the household wallet, in a
  common pot.

### A game for those who want to play

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/progression.jpg" alt="My progression: level, XP, where XP comes from"></td>
    <td width="50%"><img src="assets/screenshots/cards.jpg" alt="Mediacards: a film's card set, collected from boosters"></td>
  </tr>
  <tr>
    <td width="50%"><img src="assets/screenshots/games.jpg" alt="Games: the daily wheel, the title of the day, weekly challenges, mini-games"></td>
    <td width="50%"><img src="assets/screenshots/marketplace.jpg" alt="The marketplace: interfaces, profile looks, features, packs, boosters"></td>
  </tr>
</table>

Gamification is **optional for every member** — a four-notch gauge, from *Just the media* (no game, and an anonymous
profile) through *Passive* (XP, levels and quests as you watch) and *Collector* (the Mediacards) to *Keen* (the day's
mini-games, challenges and parties), and each member's home starts from the dashboard prepared for their notch.

- **XP, levels, coins and contribution** earned by watching, reading and listening, by asking for titles,
  and by taking part: news, wiki, tickets, feedback, events. Quests, achievements, streaks, leaderboards
  and seasonal campaigns.
- **Mini-games** drawn from your own library — the daily wheel, the title of the day, the blurred scene,
  the cast, the hidden synopsis, higher or lower, the timeline — alone or **together in a party**.
- **Mediacards** — collect your favourite films and series as trading cards cut from your own library:
  thousands of sets, rarities, boosters opened in a scene of their own.
- **The marketplace** — spend what you earn (never real money) on looks: interfaces, palettes, frames,
  name styles, badges, effects, sounds; and on features: statistics tabs, extra requests, radio requests,
  widgets, access to content. Members also fund **community projects** together.

### A community that lives on its own

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/news.jpg" alt="News: articles from the team, by category"></td>
    <td width="50%"><img src="assets/screenshots/wiki.jpg" alt="The wiki: the server's internal guide, versioned"></td>
  </tr>
</table>

- **News** with an editorial workflow, and **newsletters by e-mail** (what arrived, what is coming) at
  the rhythm each member chooses.
- **An internal wiki**, versioned, for the server's guides and rules — with **Portalab's member guide** built
  in, in English and French, each member reading it in their language, kept up to date by every release.
- **A calendar** of releases, events, campaigns and maintenance; **events and proposals** the community
  votes on; member profiles and an activity feed.
- **Terms of use** published in versions, accepted by every member.

### Help, and the truth about what is down

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/services.jpg" alt="Service status: every service, its uptime over 24 hours"></td>
    <td width="50%"><img src="assets/screenshots/feedback.jpg" alt="Feedback: surveys, bug reports and suggestions, with the team's answers"></td>
  </tr>
</table>

- **Support tickets** with attachments and replies; **feedback** — report a bug, suggest a feature, answer
  the team's surveys and review forms.
- **Service status** for every connected service, and **incidents** that say what broke, since when and
  when it was fixed — no more "is Plex down or is it me?".
- **No dead ends.** A page that is not there, one you may not open, an error, a service away, the portal
  loading or out of reach: one calm look, always with a way back home.

### Make it yours

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/settings-appearance.jpg" alt="Appearance: interfaces, light and dark, colour palettes, level badge"></td>
    <td width="50%"><img src="assets/screenshots/search.jpg" alt="Search everything: media, people, wiki, news, tickets, products"></td>
  </tr>
</table>

- **Full personalisation** — interface and palette (twelve offered, more in the shop), light or dark, text
  size, profile (avatar, frame, name style), language and region, and notification preferences per topic,
  in the portal and by e-mail.
- **Search everything** at once — titles, people, wiki pages, news, tickets, products — exact or by meaning.
- **An AI assistant** (Ollama or any OpenAI-compatible server) that answers about the server and acts only
  with the member's own rights, confirming anything sensitive.
- **Guided tours** that show each part of the portal, step by step.

<p align="center">
  <img src="assets/screenshots/phone-title.jpg" alt="A title's page on a phone" width="30%">
  &nbsp;
  <img src="assets/screenshots/phone-statistics.jpg" alt="Statistics on a phone" width="30%">
</p>

## Everything is in the administrator's hands

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/admin.jpg" alt="The control center: what needs attention, services, storage, audit"></td>
    <td width="50%"><img src="assets/screenshots/admin-gamification.jpg" alt="Gamification: how members progress, rules, levels, rewards"></td>
  </tr>
</table>

Each module can be turned on or off. Rewards, levels, quests, achievements and campaigns; card sets and
boosters; shop products, prices and sales; request quotas; themes, palettes and visual packs (sandboxed);
the members' default dashboard; news, wiki, newsletters, terms and banners; roles and permissions, single
sign-on, privacy policies; automations, the assistant's models and tools; alerts, incidents, backups and
the audit log — all from the administration, nothing in config files.

<p align="center">
  <img src="assets/screenshots/system-language.jpg" alt="Site identity: the portal's system language and country, its name, slogan, logo and icon" width="80%">
</p>

The portal's **system language and country** decide the language metadata is fetched in, whose age ratings
count and the default dates and numbers; each member keeps the interface language they choose.

## Connects to your stack

| Area | Services | What members get |
| --- | --- | --- |
| Media servers | **Plex**, **Jellyfin** / Emby | the catalog, live sessions, watching in the browser (Plex) |
| Watch history | **Tautulli** | every play, for statistics and progression |
| Requests | **Overseerr**, **Jellyseerr** | asking for titles, quotas, request status |
| Downloads | **Sonarr**, **Radarr**, **qBittorrent**, **Deluge** | the request journey, the download queue, calendars |
| Account sharing | **Tracearr** | unusual plays and trust scores, for administrators |
| Library cleanup | **Maintainerr** | "leaving soon" on titles |
| Books and audiobooks | **Grimmory** | reading and listening in the portal, reading history |
| Retro games | **RomM** | the games library, playing in the browser with saves per member, what was played |
| Radio | **SUB/WAVE** | the live station, now playing, asking the DJ |
| Metadata and art | **TMDB**, **TheTVDB**, **fanart.tv**, **SearXNG** | overviews, cast, artwork, card art |
| AI | **Ollama**, OpenAI-compatible servers, MCP | the assistant |
| Sign-in | **Authentik**, any OpenID Connect provider | single sign-on, accounts linked automatically |
| Infrastructure | **Unraid**, **Glances** | server health on the status page |

Every integration is a connector; plugins can add more without touching the core. Details in
[docs/admin/services.md](docs/admin/services.md).

## Quick start

Portalab ships as one image (`serve`, `worker` and `migrate` entrypoints) next to PostgreSQL 16. The
Compose file needs no preparation: on the first start it creates its folders and generates its secrets.

```bash
mkdir portalab && cd portalab
curl -fsSLO https://raw.githubusercontent.com/sharkhunterr/portalab/main/portalab/deploy/docker-compose.yml
docker compose up -d
```

Open `http://<server>:8080` **from your local network**: the arrival wizard creates the administrator,
sets the portal up and can bring a backup in. Then connect your services in *Administration › Services*.
The full walk-through is in [docs/getting-started.md](docs/getting-started.md).

- Everything is kept in `appdata/` next to the file: Portalab's files, the database and the secrets. Keep
  `appdata/secrets/portalab/secret_key` safe: it encrypts the credentials of your services.
- The port, the folder, the image and the reverse proxy are set in a `.env` file:
  [`portalab/deploy/.env.example`](portalab/deploy/.env.example) lists them.
- **On Unraid**, paste the file as a stack of the Docker Compose Manager plugin, with
  `PORTALAB_APPDATA=/mnt/user/appdata/portalab` in its ENV file: see
  [On Unraid](docs/getting-started.md#on-unraid).
- Upgrade with `docker compose pull && docker compose up -d`: the migrations run before Portalab restarts.

The image is published as [`sharkhunterr/portalab`](https://hub.docker.com/r/sharkhunterr/portalab)
(`latest` and one tag per release).

## Configuration

Only the bootstrap lives in the environment; everything else is set in the administration and kept in the
database (and in its backups).

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL_FILE` | — | file holding the PostgreSQL URL |
| `SECRET_KEY_FILE` | — | file holding the key that encrypts secrets (32+ bytes) |
| `DATA_DIR` | `/var/lib/portalab` | images, cards, visual packs, plugins, backups |
| `BIND_HOST` / `BIND_PORT` | `0.0.0.0` / `8080` | where the API listens |
| `LOG_LEVEL` | `INFO` | `DEBUG` … `CRITICAL` (JSON logs) |
| `TRUSTED_PROXIES` | `127.0.0.1` | the reverse proxies whose `X-Forwarded-For` is believed |
| `HEALTH_NETWORKS` | local networks | who may call `/healthz`, `/readyz`, `/metrics` |
| `SETUP_NETWORKS` | local networks | where a new (or reset) portal may be set up from |

More in [docs/configuration.md](docs/configuration.md).

## From the server's console

The administration does everything day to day; the server's command line is there for the rest. It shows
how the portal stands, handles the background jobs, the services, the members and their sessions, e-mail
and backups. It also gets a locked-out Admin back in: a forgotten password, or a lost phone.

```bash
docker exec -it portalab portalab status                         # version, migrations, worker, problems
docker exec -it portalab portalab jobs failed                    # what failed in the background, and why
docker exec -it portalab portalab services test plex             # check a connection, nothing stored
docker exec -it portalab portalab admin reset-password --login <admin>   # the Admin forgot their password
```

| Area | Commands |
| --- | --- |
| State | `status` · `services list` · `services test <name>` |
| Background jobs | `jobs list` · `jobs failed` · `jobs retry` · `jobs run <kind>` |
| Upkeep | `services sync <name>` · `search reindex` · `images retry` · `gamification recompute` · `retention run` |
| Members | `users list` · `users suspend` · `users reactivate` · `sessions list` · `sessions revoke` |
| The Admin | `admin show` · `admin reset-password` · `admin mfa-off` |
| E-mail and backups | `email test <address>` · `archive list` · `archive prune --keep N` · `archive create` · `archive restore` |

- **Reading commands** change nothing and take `--json`, for a script or Home Assistant.
- **Commands that change something** act as the system and are written to the audit log. Bulk and
  destructive ones ask to be confirmed (`--yes` in a script).
- **No secret is printed**, and no password is ever typed on the command line.

`portalab --help` lists them all. Each one is explained in
[Operations](docs/admin/operations.md#the-operator-console).

## On the internet

Put Portalab behind a reverse proxy that terminates TLS (Nginx Proxy Manager, Traefik, Caddy…), declare
that proxy in `TRUSTED_PROXIES`, and keep the first setup on your local network. Single sign-on through
Authentik (or any OpenID Connect provider) links members' accounts automatically. Portalab was audited for
the internet and scanned with Semgrep, Bandit, Trivy, Gitleaks, Nuclei and OWASP ZAP: default-deny
permissions on every route, throttled sign-in and an intrusion guard, a strict Content-Security-Policy,
sandboxed visual packs, encrypted secrets and backups. The checklist is in
[`portalab/docs/internet-exposure.md`](portalab/docs/internet-exposure.md).

## Documentation

| For | Read |
| --- | --- |
| Installing and running it | [Getting started](docs/getting-started.md) · [Configuration](docs/configuration.md) · [Operations](docs/admin/operations.md) |
| Members | [Media](docs/members/media.md) · [Retro games](docs/members/retro-games.md) · [Households](docs/members/households.md) · [Statistics](docs/members/statistics.md) · [Gamification](docs/members/gamification.md) · [Community](docs/members/community.md) · [Support](docs/members/support.md) · [Personalisation](docs/members/personalization.md) · [Assistant and search](docs/members/assistant.md) |
| Administrators | [Services](docs/admin/services.md) · [Members and roles](docs/admin/members-and-roles.md) · [Gamification and economy](docs/admin/gamification-and-economy.md) · [Content](docs/admin/content.md) · [Customisation](docs/admin/customization.md) · [AI and automations](docs/admin/ai-and-automations.md) |
| Developers | [Module guides](portalab/docs/) · [Plugin authoring](portalab/docs/plugin-authoring.md) · [Visual packs](portalab/docs/visual-packs.md) |

## The story behind Portalab

I share my NAS with family and friends, and the same messages kept landing on my phone: *"Why isn't the
film I just requested on Plex yet?"*, *"Why can't I open the books any more?"*, *"Plex isn't working"*… I
wanted fewer messages to answer, and I wanted to give everyone something new: my whole ecosystem in one
place, with a playful game on top for those who want it — and only for them. That is how **Portalab** was
born.

### Built with AI

> [!NOTE]
> **Every line of Portalab's code was written by AI.** Everything else is mine: I lead the project from
> start to finish — I decide what it should be, write each specification, steer and review the work, and
> test every phase of development myself. I keep looking for what to improve next, and plan where the
> project should go in the long run.

Why not write the code myself? I don't have the skills — and I would genuinely love to learn. But I am a
young dad, and my free time fits between two bottle feeds. That is where Portalab gets built: one spec, one
test, one idea at a time.

## Architecture

```mermaid
flowchart LR
  browser["Members and administrators<br/>browser or phone"]
  proxy["Reverse proxy<br/>TLS, optional"]

  subgraph image["One Docker image"]
    serve["serve<br/>API · interface · live updates"]
    worker["worker<br/>jobs · periodic syncs · event consumers"]
    migrate["migrate<br/>schema upgrades before each start"]
  end

  db[("PostgreSQL 16<br/>one schema per module<br/>job queue · event outbox")]
  files[/"appdata<br/>images · cards · packs · plugins · backups"/]

  stack["Your services, through connectors<br/>Plex · Jellyfin · Tautulli<br/>Overseerr / Jellyseerr · Sonarr · Radarr<br/>qBittorrent · Deluge · Maintainerr<br/>Grimmory · RomM · SUB/WAVE<br/>TMDB · TheTVDB · fanart.tv · SearXNG<br/>Ollama · OpenAI-compatible<br/>Authentik · OpenID Connect · Unraid · Glances"]

  browser --> proxy --> serve
  serve <--> db
  worker <--> db
  migrate --> db
  serve --- files
  worker --- files
  serve --> stack
  worker --> stack
```

The web process answers members and streams live updates; the worker runs the jobs and the periodic syncs
with your services. Both share PostgreSQL: jobs, domain events and live notifications are written in the same
transaction as the change they report, so nothing is announced that did not happen.

| Part | Stack |
| --- | --- |
| API and worker | Python 3.12, FastAPI, SQLAlchemy 2 (async), Alembic — one PostgreSQL schema per module, jobs and events through the database |
| Interface | React 19, TypeScript, Vite, TanStack Query, Radix UI, design tokens, Plus Jakarta Sans and Inter |
| Delivery | one Docker image (read-only, non-root, no capabilities), PostgreSQL 16 |

The code is organised in layers, each importing only the ones below it — enforced by import-linter:

```mermaid
flowchart TB
  app["app<br/>composition root · CLI · HTTP"]
  modules["modules<br/>media · requests · support · gamification · …"]
  connectors["connectors<br/>one per service"]
  sdk["sdk<br/>the only door for plugins"]
  caps["capabilities<br/>contracts between modules"]
  core["core<br/>database · jobs · events · authorization"]
  plugins(["plugins"])

  app --> modules & connectors
  modules & connectors --> sdk --> caps --> core
  plugins -.-> sdk
```

Modules never import each other: they talk through capabilities and events. Plugins and visual packs only
see their SDKs, and visual packs run sandboxed. English and French are included.

## Development

```bash
# backend — Python 3.12 with uv; integration tests need a PostgreSQL (see portalab/CLAUDE.md)
cd portalab/backend && uv sync
uv run pytest -n auto --dist loadfile
uv run ruff check . && uv run mypy && uv run lint-imports --config importlinter.ini

# frontend — Node 22
cd portalab/frontend && npm ci
npm run lint && npm run typecheck && npm test && npm run build
```

The screenshots are taken from a running portal with
`portalab/scripts/guide_shots.mjs assets/screenshots/shots.json` (read-only).

## Brand

Icon, favicon and banner are drawn from Portalab's own default theme — sources and palette in
[`assets/`](assets/README.md), rendered with `npm run assets`.

<p align="center">
  <img src="assets/icon.jpg" alt="Portalab icon" width="96">
</p>
