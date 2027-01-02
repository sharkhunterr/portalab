# GitHub Releases — Portalab

> Release notes for the GitLab and GitHub release pages. The **first `# vX.Y.Z` block** of this file is what
> the release pipeline posts (`release:gitlab` / `release:github`), and `npm run release` refuses to run
> unless that block is the version about to be released. Write the new block at the top, in English,
> **before** `npm run release:full`; `npm run release:notes` shows what will be posted. The version that
> block announces is the one released when it is above the current one (a major or minor release is chosen
> by writing its notes); otherwise the commits decide (`feat` → minor, `fix` → patch).
>
> Every release after v1.0.0 lists the GitLab issues it closes, sorted by kind: `npm run release:issues`
> prints them (security, fixed, new, documentation and tooling, improved) — rewrite each title in English,
> as a member or an administrator would read it. The GitLab instance is private: no issue number, each line
> starts with its kind's tag instead (`security`, `bug`, `feat`, `doc`, `improvement`). The release script
> refuses notes without a `### Closed issues` part (v1.0.0, the first public release, is the exception).
>
> Images are absolute links pinned to the tag (`https://raw.githubusercontent.com/sharkhunterr/portalab/vX.Y.Z/assets/screenshots/<name>.jpg`):
> release pages do not resolve relative paths.
>
> Template:
>
> ```markdown
> # vX.Y.Z
>
> ## Portalab vX.Y.Z — <short title>
>
> <one or two sentences: what this release brings>
>
> <a screenshot of the headline feature, when there is one>
>
> ### Highlights
> - **<feature>** — what a member or an administrator can now do.
>
> ### Closed issues
>
> #### Security
> - `security` <what was exposed, what is closed now>
>
> #### Fixed
> - `bug` <the symptom as users saw it — what happens now>
>
> #### New
> - `feat` <what members or administrators can now do>
>
> #### Documentation and tooling
> - `doc` …
>
> #### Improved
> - `improvement` …
>
> ### Upgrading
> - `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts); anything else to do.
>
> ---
> ```

---

# v1.38.0

## Portalab v1.38.0 — The rules of the server, and what to do when they are not respected

Administrators can now write the rules of the server once, see who may be breaking them with Tracearr, and act: warn, restrict, ban or delete. Members see where their account is used from and on which devices.

![Acting on a member's account: what is closed, and the rules concerned](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.38.0/assets/screenshots/admin-measures.jpg)

### Highlights
- **Warn, restrict, ban, delete** — from a member's card or from an alert. A restriction closes only what is ticked, or lowers the number of requests, for a time or until it is lifted; a ban cuts the linked accounts on Plex, Jellyfin, Seerr, RomM, Grimmory and Authentik, and can be undone. Nothing is ever decided by Portalab itself, and the administrator reads what the member will read before anything leaves.
- **The rules in the terms of use** — a numbered list, part of each version of the terms. One or several are ticked when acting on someone, and the member finds them explained in the e-mail and in the portal.
- **Tracearr** — a new connector: its alerts grouped by rule and member, how much it trusts each account, and the matching rules ticked in advance. Without Tracearr, none of this shows: Portalab watches over nobody by itself.
- **My devices and my map** — each member sees the devices that played with their account and where they watch from, on a world map. With Tracearr, a new device waits for their « That was me ». Administrators have the map of everyone.
- **Me among the others** — a member's figures next to the middle and the first member, no one named, and the disk their requests take.

### Closed issues

#### Fixed
- `bug` A film just imported showed « Waiting for approval »: it now says it will be playable soon, and its page turns to « Watch » by itself

#### New
- `feat` Administrators can warn, restrict, ban and delete a member, with their accounts on the services
- `feat` The rules of the server, written in the terms of use and cited in a warning, a restriction or a ban
- `feat` Tracearr, devices, the map of the connections, the disk taken by requests, and a member among the others

#### Improved
- `improvement` Phone app: « Me » goes straight to what matters; badges, title and « Customise » are on « My profile »

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Tracearr needs its public API key (Settings → General).
- Plex offers no official way to stop a share from another application: try a restriction or a ban with a trial account first. Only linked accounts are cut.

---

# v1.37.1

## Portalab v1.37.1 — A start that waits for its database

Portalab now starts properly when its database comes up after it, as happens when a backup or a reboot of the host restarts the containers one by one.

### Highlights
- **No more half-started portal** — Portalab waits for its database, then tries again whatever failed until its settings, services and plugins are all there, without another restart.

### Closed issues

#### Fixed
- `bug` A portal started before its database ran without its services, its settings and its plugins until its next restart: no stream details in the plays, the assistant reported as not configured

### Upgrading
- `docker compose pull && docker compose up -d` (no migration).

---

# v1.37.0

## Portalab v1.37.0 — How every play is streamed

The administrators' dashboard now says how each film or episode is streamed, live and in the history: converted or not, from what to what, at what rate and from where.

### Highlights
- **Playing now, in full** — each play wears a badge (direct play, direct stream or transcoding) with its quality and bitrate. One touch unfolds the rest: the picture, the sound and the subtitles before and after conversion, graphics card or processor, bandwidth, connection, IP address and place, application.
- **The past plays too** — with Tautulli, the history says the same of every play, old ones included, on lines laid out anew for a phone.
- **Addresses stay where they are** — read when an administrator looks, for media managers only, and never stored in Portalab.

### Closed issues

#### Fixed
- `bug` Phone app: the notifications of XP, coins or contribution earned did not say how much
- `bug` Phone app: a tall notification was cut off at the top

#### New
- `feat` Dashboard: how each play under way is streamed (Plex, Jellyfin), and how past plays were (Tautulli)

#### Improved
- `improvement` Dashboard: the play history's lines are tidier on a phone

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). The past plays' details need Tautulli: Plex does not keep them. Where an address is comes from plex.tv, which knows it already; a Jellyfin address is never sent anywhere.

---

# v1.36.0

## Portalab v1.36.0 — Why a title is leaving, and a phone app that fits every screen

A title about to be deleted now says which rule chose it, on what conditions, and what really keeps it. The phone app's shop is light again, a profile wears what its member chose, and nothing runs off the screen any more.

### Highlights
- **« Leaving soon » explains itself** — the box reads the Maintainerr rule itself and tells its conditions in plain words (« Nobody has watched it », « In the library for more than 90 days »), never with a member's name. What keeps the title follows that rule: watching it when that is enough, a watchlist, or a rescue — and it says plainly when watching is not enough. The assistant answers with the same facts.
- **A light shop in the phone app** — products come a page at a time instead of an endless list of moving previews, the previews out of sight stop, and the filters can hold them all still. Each row of the front has its « See all ».
- **Profiles as their members made them** — in the phone app too, a profile wears its banner or film backdrop, name style, level badge, title and badges; « Customise » opens right there.

### Closed issues

#### Fixed
- `bug` Phone app: the shop lagged after a few screens, and its products, search and filters ran off the right of the screen
- `bug` Phone app: a profile only showed the avatar's frame, not the banner, the name's style, the title and the badges
- `bug` Phone app: « Buy a rescue » and the links to one kind of product opened the shop's front instead of those products
- `bug` Player: the picture-in-picture button did nothing on a phone that refuses it — it now says what to allow, and shows when the small window is open

#### New
- `feat` « Leaving soon »: the cleanup rule's conditions for the title, and what takes it off the list
- `feat` Phone app: « See all » on the shop's rows, and the profile's looks changed from the app

#### Documentation and tooling
- `doc` The automatic check of page widths now sees what the phone app's frame cuts off, and tests the shop and the profile on every size of screen

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). With Maintainerr, a rule that Maintainerr cannot check for a title (Seerr unreachable, for example) is told as such: its list may be out of date.

---

# v1.35.0

## Portalab v1.35.0 — Films as they are, and a real TV app

The portal's player now sends a film as it is to every device that can play it, at the quality of Plex's own web app, and follows the connection for good. The TV app is rebuilt around full title pages and the remote.

### Highlights
- **The file itself, not a conversion** — HEVC and AV1 films play untouched where the device decodes them, 4K and HDR included, with their AC-3 or E-AC-3 sound up to 7.1 when it plays there. They were all converted before, several times heavier. A format that fails after all gives way to H.264 by itself, where the film was; « Playback info » says why a film is converted.
- **« Auto » that follows the connection** — it starts with the file itself, lowers the quality before the picture stops, leaves short dips to the buffer and comes back within seconds. It no longer starts far too low on a home's network.
- **Better pictures on a slow connection** — conversions are HEVC where the device plays it: 1080p from 4 Mb/s and 720p from 2, HDR kept. A 6 Mb/s step is added, and the menu names the size really obtained.
- **A TV app worth its screen** (`/tv`) — a title opens a page of its own: ratings, length, seasons and episodes, cast, reviews, videos, saga, titles like it, with resume, trailer, lists, follow and rating from the remote. Pages for a person, the whole library by kind and genre, and a search with an on-screen keyboard.
- **The remote drives everything** — OK, the arrows, Back and the media keys in the player too; Back finds the section, the row and the card left.
- **Each member's TV** — the kinds shown are theirs to choose; books are hidden there by default.

### Closed issues

#### Fixed
- `bug` Player: « Auto » started films at a very low quality on a home's network, and could never raise it again
- `bug` Player: « Auto » did not react when the connection collapsed during a film
- `bug` Player: choosing an ASS subtitle had the whole picture converted
- `bug` Player: subtitles, chapters and « Skip intro » could be some seconds off after resuming a film
- `bug` Player: the audio boost had no effect on a sound sent as it is

#### New
- `feat` Player: files play as they are (HEVC, AV1, 4K, HDR, sound up to 7.1), as in Plex's own web app
- `feat` TV app: full title pages, a player made for the remote, the kinds shown chosen by each member, books hidden by default

#### Improved
- `improvement` Player: HEVC conversions where the device plays them, each quality at the largest picture its bitrate allows
- `improvement` The countries and the status of a title are told in the member's language everywhere

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). In Plex, « Enable HDR tone mapping » (Settings > Transcoder) keeps the colours of HDR films right on the devices they are converted for. Chromecast still receives H.264.

---

# v1.34.0

## Portalab v1.34.0 — A dashboard for the administrators

One page tells the administrators who is here, what plays, how the members progress and what waits for an answer, with the actions one takes on each line. It comes with the whole history of the plays.

### Highlights
- **The dashboard** — first in the administration, on a computer and in the phone app: what plays now, the members (online or last seen, what they play or played last, their streak), the requests, tickets and feedback to handle, the series each one follows, the latest additions, the assistant's figures, the banners showing and the latest news.
- **An action on every line** — approve or decline a request, take or resolve a ticket, answer a feedback, write to a member or sign them out, stop a play with a word on their screen (on Plex with a Plex Pass, or on Jellyfin), publish, feature or archive a news article, take a banner down.
- **Every play, in a table** — filtered by member, kind, period or text; a line unfolds on all that is known of the play (start and end, time watched and paused, device, stream, service) and on who else played the title.
- **Progress since the start** — each member's level or XP since their first XP, the levels reached marked on the way, beside the progression computed in Gamification > Gains: who runs ahead of it, and who behind.
- **A lighter first visit** — the administration's texts are loaded with its pages: everyone's first visit downloads about 50 KB less.

### Closed issues

#### Fixed
- `bug` App: the search of the administration's pages showed a frame inside its frame
- `bug` Gamification: the charts could be reached with the keyboard while hidden from screen readers

#### New
- `feat` Administration: a dashboard that gathers everything, with quick actions and the complete play history
- `feat` Administration: every member's progress since their first XP, beside the computed progression

#### Improved
- `improvement` Privacy: beside the visibility of one's plays, a sentence says that the portal's administrators always see them

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). The dashboard shows each administrator what their role may read: the plays need « Manage media », the members « Manage users ».

---

# v1.33.0

## Portalab v1.33.0 — A Configuration page where every setting has its place

The administration's Configuration page is reorganised: every setting is filed in an area and a section, with a title and a sentence, and none is out of sight any more.

### Highlights
- **Areas and sections** — twelve areas, each divided into short sections: the everyday settings first, the advanced ones folded below them, in the same place.
- **Nothing hidden** — the defaults of the choices members can make for themselves (the trailers behind the titles, for instance) were only shown in the advanced mode: they are now with the others. Settings edited on another administration page are listed too, with a link to it.
- **Search everywhere** — the search covers every area, and « Changed settings » shows only what differs from the original values.
- **Fields made for their values** — lists, themes, languages and servers are chosen or added one by one instead of being typed as raw text.

### Closed issues

#### Fixed
- `bug` Settings: harmless values were shown as `***`, so some switches looked on while they were off. The wheel's and the Advent calendar's editors could save that mask back, and the draw then used the default wheel: what was saved that way works again
- `bug` Settings: the audit log's copy to a file or to a syslog server could not be set from the administration

#### New
- `feat` Administration: the Configuration page by areas and sections, with a search over every setting

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). No setting changes value.

---

# v1.32.0

## Portalab v1.32.0 — Trailers behind the titles, and series that say what is missing

In the phone app, a title's trailer can now play behind its page, and a series tells which episodes are here, which are missing and when the next ones come out.

### Highlights
- **Trailers in the background** — at the top of a film's, a series' or a game's page, the trailer plays without sound instead of the images taking turns, when there is one. A switch on every page chooses « images » or « trailer »: the choice is the same for every title and follows the member's account. The sound is one tap away.
- **The administrator sets the default and the source** — off to begin with; trailers come from YouTube, from Plex first and YouTube otherwise, or from Plex only. Plex's files are passed on as they are: nothing is converted, but they use the server's connection (3 Mb/s at most per member).
- **« Partially available »** — a series with missing or upcoming episodes says so, with how many are here and the date of the next one (« 2/8 episodes · next on Jan 4 »). The episodes missing and to come take their place in the list, with their dates; seasons to come too. The portal's page and the TV app tell them as well.
- **A lighter Community page** — the news are small cards, and a newsletter's title is written once.

### Closed issues

#### Security
- `security` The charts' library (es-toolkit) updated to its corrected version (GHSA-mc5p-3gj7-h877)

#### Fixed
- `bug` App: a newsletter's title was written twice on Community, on its cover and below it

#### New
- `feat` App: a title's trailer behind its page, with a switch each member sets once for every title
- `feat` Administration: the default and the source (YouTube, Plex first, Plex only) of the background trailers
- `feat` Media: series partially available, with the dates of the episodes to come (from Sonarr)

#### Improved
- `improvement` App: smaller news cards on Community

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). The background trailers are off until an administrator turns them on (Settings > Media) or a member uses the switch: with YouTube as the source, the browser then reaches YouTube as soon as a page opens.
- The episodes missing and to come are read from Sonarr: a series it does not follow is shown as before.

---

# v1.31.0

## Portalab v1.31.0 — The media tab becomes the app's home

The phone app now opens on the media: filters each member sets up for themselves, live TV and the radio a tap away, a TV guide of its own, and an assistant that keeps to what you ticked.

### Highlights
- **The media tab is the app's home** — the « Today » screen is gone; the running campaign is on Play and the latest news on Community. The kinds (films, series, audiobooks, books, games) are filters you tick, several at once, shared by Featured, Discover, Library and Requests. A sheet sets up which ones are shown and ticked by default.
- **Live TV and the radio on Featured** — a row of small channel cards with what is on now, the radio under it, whichever kinds are ticked. « TV guide » opens the guide as a screen of the app: six hours of every channel, a programme told in a sheet, its channel one tap away.
- **« In the mood for… » keeps to your filters** — with only films ticked, the assistant proposes films; the block shows the kinds it searches, and « Guide me » offers only those. A wish that names another kind (« an audiobook for the road ») still wins.
- **Three « Auto » qualities in the player** — balanced (the administrator's profile, as before), quality first, or smooth first, which starts a conversion lighter and lowers it at the first stall.
- **« Continue » shows a series once** — by its name and poster, with the episode where you stopped.
- **Something else to see each time** — « In the library » on Featured is drawn at random at each visit, and the Library gets a « Shuffled » order with its « Shuffle » button.
- **Community opens on what moves** — the leaderboard, the news, the shortcuts, then the members.

### Closed issues

#### Fixed
- `bug` Media: « Continue » showed every episode begun of a series as its own card — the series is shown once, and resumes the episode left last
- `bug` App: the live TV cards turned white, their title unreadable, with a light theme
- `bug` TV guide: the channels' column left the side when scrolling through the hours

#### New
- `feat` App: the media tab as the home, with kind filters each member sets up, shared by its four pages
- `feat` App: live TV and the radio on Featured, and the TV guide as a screen of the app
- `feat` App: « In the library » drawn at random at each visit, a shuffled order in the Library
- `feat` Assistant: « In the mood for… » searches only the kinds ticked, and shows them
- `feat` Player: « Auto » balanced, quality first or smooth first

#### Improved
- `improvement` App: the Community page leads with the leaderboard and the news, the members' list one tap away

#### Documentation and tooling
- `bug` Nightly regression: the profile banners and backgrounds ran out of time — the time given now follows the number of designs

### Upgrading
- `docker compose pull && docker compose up -d` (no migration). The app's former first screen, `/app`, opens the media tab: bookmarks and installed apps keep working.

---

# v1.30.0

## Portalab v1.30.0 — Delete a ticket for good, an e-mail summary of its own

Support staff with the right permission can now delete a ticket or a piece of feedback for good, and the e-mail summary of notifications no longer holds back the e-mails members asked for.

### Highlights
- **Delete for good** — a ticket (with its messages, history and files) or a piece of feedback (with the ticket made from it) can be deleted from its page or in bulk from the queues. Two new permissions, `tickets.delete` and `feedback.delete`, given to no role by default; every deletion is in the audit log.
- **The e-mail summary is an e-mail of its own** — daily or weekly, it sums up every portal notification of the period, those with an e-mail of their own too. It no longer replaces the e-mails of the categories: an incident (or any category whose e-mail is on) goes at once, whatever the summary. « No summary » now means just that, instead of « one e-mail per notification ».

### Closed issues

#### New
- `feat` Support: delete a ticket or a piece of feedback for good (a feedback turned into a ticket takes its ticket with it)
- `feat` Notifications: the e-mail summary sums up all the portal's notifications and no longer holds the other e-mails back

### Upgrading
- `docker compose pull && docker compose up -d` (one migration runs before Portalab restarts: the support history accepts a deletion made by the new permissions, nothing else). Members on a daily or weekly summary now also get, at once, the e-mails their categories ask for; set the default summary to « No summary » (Settings → Communication) if that is what you want. E-mails held for a summary by the former rule are not sent: they are in the next summary.

---

# v1.29.0

## Portalab v1.29.0 — Smooth playback on a phone's network, finer library filters

Films now play smoothly away from home: the player's new « Auto » quality follows the connection, both ways. The web app's library filters games by platform and every title by a span of years, and administrators choose whether an incident goes out by e-mail.

![The web app's library filters: platforms and a span of years](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.29.0/assets/screenshots/phone-library-filters.jpg)

### Highlights
- **« Auto » quality, the new default** — the player starts from the connection (a converted quality on a phone's network, the file itself on a good one), lowers the quality when the picture keeps stopping and raises it again when the measured throughput allows; a short notice says so. Administrators choose how it moves (Settings → Media): « Careful » (the default), « Quality » (raises sooner, keeps less margin), or their own margins, wait and start bitrate.
- **Every conversion at hand** — the quality menu offers every conversion up to the file's own resolution (a 1080p HEVC file can be converted to 1080p H.264, as Plex's apps do); a quality picked by hand is always converted, and « Auto » leaves it alone.
- **Library filters in the web app** — games by platform, and every kind by a span of years (« from » / « to », either end open) instead of fixed decades.
- **Incidents and e-mail** — declaring an incident asks whether to e-mail it (off by default); ticked, the members who chose e-mail for incidents get it.

### Closed issues

#### Fixed
- `bug` A film played in the portal stopped every few seconds on a phone's network: it was converted at its full ~20 Mb/s — the « Auto » quality now adapts to the connection
- `bug` The communication policy listed service outages twice (portal and e-mail): one line now, as members see it
- `bug` « Portal operations » (errors, jobs, worker) appeared among every member's notification settings: administrators only now
- `bug` The assistant's button sat in the wrong place on a computer until first opened
- `bug` A raw « Extensions » form (type and name typed by hand) lingered under the administration's configuration: removed, each kind is switched on its own page

#### New
- `feat` Web app library: filter games by platform, and any title by a span of years
- `feat` Incidents: choose whether a declared incident (and its updates) is told by e-mail
- `feat` Player: administrators choose how « Auto » moves — careful (default), quality, or their own values

### Upgrading
- `docker compose pull && docker compose up -d` (two small migrations run before Portalab restarts: an incident's e-mail choice, a message's channels). « Auto » starts in the « Careful » profile; nothing else to do.

---

# v1.28.0

## Portalab v1.28.0 — « Guide me », and the libraries' own statistics

« In the mood for… » gets a second tab for members who do not know what they want: a few quick questions, each one adapted to the answers before, then the titles. The statistics gain a « Server » view of the libraries themselves: what they hold, what came in, when it came out and how much of it has been discovered. The whole server's activity is now called « Community ».

<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.28.0/assets/screenshots/phone-guide.jpg" alt="« Guide me » on the phone app's media page: the answers so far as chips, and the next question with its choices and how many titles each one leaves" width="300">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.28.0/assets/screenshots/phone-library-stats.jpg" alt="The « Server » statistics in the phone app: the titles in the library, the additions against the previous period, the split by kind and the additions day by day" width="300">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.28.0/assets/screenshots/library-stats.jpg" alt="The « Server » statistics on the portal's page: key figures, the additions chart by kind, the share discovered by you, your household and the community, genres, consoles and release years" width="560">

### Highlights
- **« Guide me » in « In the mood for… ».** First the kind (film, series, book, audiobook, game), then a few questions the assistant chooses and words: mood, genres, themes within them, console, length, era, reputation, who watches. Each choice says how many titles it leaves, the mood narrows the genres offered next, and every answer stays editable. « Propose now » gives the titles at any time; the assistant stops by itself when enough is known. Each step shows while it happens (loading the model, writing the question).
- **« Retro » means the whole game library.** Asking for a retro game now looks through every game of the library, whatever its year.
- **The libraries' own statistics.** A new « Server » tab on the statistics, in the phone app and on the portal: titles by kind, additions over the period against the period before, the biggest genres and consoles, the release years by decade, the share of each library watched, read, listened to or played by you, your household and the community, and the latest arrivals.
- **« Community ».** The statistics of everyone's activity are now called « Community ».

### Closed issues

#### Fixed
- `bug` On the pocket interface, the page label of the d-pad screen was hard to read. It now has enough contrast.
- `bug` Some animated backgrounds were too slow on computers without a graphics card. They are smooth again.

#### New
- `feat` « In the mood for… » can ask a few questions, one after the other and adapted to the answers, for members who do not know what they want.
- `feat` The statistics show the libraries themselves under « Server », and everyone's activity under « Community ».

### Upgrading
- `docker compose pull && docker compose up -d`. Nothing else to do.

---

# v1.27.0

## Portalab v1.27.0 — « In the mood for… »: say what you want, the assistant picks

On the media page, a member says in one sentence what they feel like and the assistant picks up to five titles from the library, each with why. The assistant's chat can do the same, answers the question asked in the member's language, and typing in it is smooth again. Administrators see every tool the assistant used, « In the mood for… » included, and how long each takes.

<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.27.0/assets/screenshots/phone-mood.jpg" alt="« In the mood for… » on the phone app's media page: the wish « Une comédie romantique de Noël », the genres understood, and five titles with their posters and why each fits" width="300">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.27.0/assets/screenshots/ai-dashboard-tools.jpg" alt="The assistant's dashboard: a bar chart of every tool called, succeeded and failed, above a table with each tool's calls, median time and failures" width="560">

### Highlights
- **« In the mood for… » on the media page.** « Un polar à écouter en voiture », « les pires films », « un jeu de plateforme rétro »: the assistant reads the wish (kind, genres, console, years, length, for children, the best or the worst rated), the library finds the titles that fit and the member may open, and the assistant picks up to five, each with one line on why. Each step shows as it happens. It runs on the model set in **Admin > AI** and each member's allowance.
- **Under the administrators' control.** **Admin > AI > Tools > Portal AI features** turns it off, and sets how many titles the assistant chooses from (5 to 30, 15 by default).
- **A chat that answers the question.** Asked for advice (« un film de Noël »), the assistant now looks through the library the same way, and shows the titles as poster cards. It answers in the language of the question, and about the question, even after reading data in English.
- **Smooth typing in the assistant.** Typing in the assistant's box no longer stutters, whatever the page behind it.
- **What the assistant does, measured.** The dashboard charts every tool called, succeeded and failed, with « In the mood for… » among them, and how long each tool takes. Usage by hour is a real chart, and every day keeps its label.
- **« Me » in the phone app** has two tiles: my community page with my achievements, and my progression.

### Closed issues

#### Fixed
- `bug` Typing in the assistant was choppy when a busy page sat behind it, most of all the phone app's media page. Typing is smooth now.

#### New
- `feat` Members describe what they want in a sentence and the assistant picks titles from the library, on the media page and in the chat; administrators can turn it off, set how many titles it chooses from, and follow its use and speed on the assistant's dashboard.
- `feat` The phone app's « Me » screen links to my community page and my progression.

### Upgrading
- `docker compose pull && docker compose up -d` (a migration adds the table that counts « In the mood for… » for the dashboard). Nothing else to do.

---

# v1.26.1

## Portalab v1.26.1 — titles leaving soon, shown everywhere in the phone app

A title the server is about to delete now says so wherever the phone app shows it, and its page explains why and how to save it. The title page's journey and the new deletion notice fold and unfold the same way, with a short animation.

### Highlights
- **A « leaving soon » badge on every poster.** Library, search, rows, sagas, « You'll like too » and the TV view: a poster whose title is on the deletion list carries a badge with when it goes. A series with only some seasons leaving is marked too. Saving a title removes its badge at once.
- **Why a title is leaving, on its page.** Under the actions, a red notice says when the title goes (or which seasons). **Save** unfolds the rules that picked it, the rescues left, and **Save this title**, or **Buy a rescue** when none is left. **Ask the assistant** is next to it. A saved title shows a single line.
- **One folding pattern.** The journey of an available title and the deletion notice share the same header, text sizes and a short unfolding animation (off when the device asks for reduced motion).

### Closed issues

#### New
- `feat` The phone app shows a « leaving soon » badge on the poster of every title the server is about to delete, and a notice on its page with its rules and a way to save it.

### Upgrading
- `docker compose pull && docker compose up -d`. Nothing else to do.

---

# v1.26.0

## Portalab v1.26.0 — administration, search and asking for titles in the phone app

The phone app can now be used to run the portal: every administration page opens inside it, and an announcement or the servers' health are one tap away. Searching covers everything, as on the portal. A film or a series not on the server yet has its own page, laid out like a library title, and can be asked for without leaving the app. On a computer, the banners, the notifications and the assistant leave more room to the page.

<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.26.0/assets/screenshots/phone-discover-title.jpg" alt="A film not on the server yet in the phone app: its backdrop, poster, scores and age, a Request button, then its About, Cast and Videos tabs" width="260">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.26.0/assets/screenshots/phone-search-all.jpg" alt="The phone app's search, Everything view: the library, people and titles to request in one list" width="260">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.26.0/assets/screenshots/phone-admin.jpg" alt="The administration inside the phone app: the hubs an administrator holds, with what waits in each" width="260">

### Highlights
- **Administration in the phone app.** Administrators get a shield in the app's dock. It lists the administration hubs they hold, with a search and a count of what waits. Every page opens inside the app. Support tickets, the queue and member pages are the app's own screens, and tables become rows that fit a phone.
- **Announcements corrected after they are out.** Whoever can broadcast can change an announcement's title, message, link, tone, end date and whether members may close it, from the app's status sheet or **Admin > Announcements**. The banner changes at once. Messages already sent stay as they were.
- **The servers in the status sheet.** Each server that reports metrics (Glances, Unraid) shows its storage, and to the infrastructure team its processor and memory with the last hour as a small chart. Administrators choose which servers appear.
- **Search everything from the app.** The search's **Everything** view brings the library, people, members, news, tickets and titles to request together, as on the portal. Books no longer push games out of the titles to request.
- **Titles to request, with their own page.** A film or a series the server does not have opens a page in the app laid out like a library title's: scores and age, seasons and where each stands, About (facts, studios, budget, keywords), Cast, Videos and pictures from the connected providers, and titles like it. **Request** asks for it right there (seasons, 4K, the requests left). The upcoming titles of the charts and the feed offer **See** and **Request** too.
- **Me, Media and Statistics in the app.** **My follow-up** gathers my requests, my feed, my reserve and my purchases, each with a count of what is under way. **My feed** manages my sources (RSS, YouTube, podcasts, Reddit, OPML import and export). The request statistics show me, my household or the whole server. **My activity** sums up what I did on the portal. Media adds **For later**, **Favourites** and **Leaving soon** rows.
- **More room on a computer.** Banners stop at the sidebar, the notification panel is wider, a title's synopsis uses the full width and its journey reads as a timeline. The assistant opens as a window at the bottom right and leaves the page usable.

### Closed issues

#### New
- `feat` Every administration page can be reached and used inside the phone app, from a new dock tab.
- `feat` A live announcement can be corrected from the app's status sheet and the administration page.
- `feat` The app's status sheet shows the servers' storage, processor and memory.
- `feat` The app's search has an Everything view, with games among the titles to request.
- `feat` The app's Me, Media and Statistics areas: my follow-up with counts, my feed, my reserve, my activity, request statistics by scope, new media rows.
- `feat` On a computer: banners beside the sidebar, a wider notification panel, a full-width synopsis, the journey as a timeline and a docked assistant. In the app: feed sources, reserve and incident counts, Leaving soon, and a page and a request flow for titles not on the server.

### Upgrading
- `docker compose pull && docker compose up -d`. Nothing else to do.

---

# v1.25.0

## Portalab v1.25.0 — videos in the news, the household in the app, French answers

Editors can now put videos in articles and wiki pages. Households are managed entirely from the phone app, Discover changes its lists and adds rails made for each member, and the assistant can be told to always answer in French. Titles deleted from Grimmory, RomM or Plex now leave the portal on their own.

### Highlights
- **Videos in the news and the wiki.** An editor adds an MP4 or WebM video (up to 100 MB) to a text. It plays in the portal and on phones (Safari included). An e-mailed article links to the video. Each file is checked before it is kept, and its metadata is removed.
- **The household in the phone app.** The family's dashboard, the profiles and their settings, the screen-time planner (one row a day, a tap to edit the day), the access requests and the linked accounts are now the app's own screens. **Me** holds a single **Settings** row leading to every settings page, with a search.
- **Discover, varied and personal.** Lists change every four hours and put what you have seen last. New rails appear: popular on two streaming platforms, a person or genre you follow, a saga you started, popular on the server, to see again.
- **Answers always in French.** **Admin > AI > Identity > Answer language**: automatic, always French or always English. In French, everything the assistant is told is in French too, so it stays in French.
- **Removals follow the source.** Grimmory, RomM and Plex list their whole library at each sync, and what they no longer list now leaves the portal. If more than 20 % would go at once (an unmounted disk, for example), nothing is removed: **Admin > Services** explains it and offers **Remove them**.

### Closed issues

#### Fixed
- `bug` A title deleted from Grimmory, RomM or Plex stayed in the portal until a full resync that no screen offered. Routine syncs now remove it, with a guard against large losses.
- `bug` Books whose publication date in Grimmory was a placeholder (« 0101-01-01 ») never reached the portal. They now appear, without the date.
- `bug` A long banner announcement could not be read past its first line, and « Learn more » left straight for its link. It now opens the whole announcement; a link sign shows when it leads to a page, and the announcement offers « Open the page ».
- `bug` An unexpected server error did not say which page or call failed. It now records the route.

#### New
- `feat` Editors can add videos to articles and wiki pages, playable on phones and linked from e-mailed articles.
- `feat` The household (profiles, schedules, requests, dashboard) is managed from the phone app's own screens.
- `feat` Discover varies its lists and adds rails made for each member.
- `feat` A member is told when their library access (Grimmory) has expired, with one tap back to its sign-in.
- `feat` The gains journal names each boost in a gain's calculation (boost, campaign, streak, pace).
- `feat` The administrator chooses the assistant's answer language; in French, its instructions are in French as well.

### Upgrading
- `docker compose pull && docker compose up -d`.
- The first sync of Grimmory, RomM and Plex after the upgrade removes the titles they deleted in the past. If more than 20 % of a library is missing, the removal waits for your confirmation in **Admin > Services**.
- With a small local model (Mistral 7B, for example), set the AI reasoning level to « none »: such models refuse requests that ask for reasoning.

---

# v1.24.0

## Portalab v1.24.0 — sagas in order, a metadata cache, sittings shared

Titles now show their place in their series, saga or franchise, so you know which one to start with. The administrator decides how the metadata services' answers are kept, and pages that ask them open faster. Book and audiobook sittings in the portal are now sent to Grimmory as reading sessions, so another portal on the same library sees them too.

### Highlights
- **Which one comes first.** A title's page numbers the posters of its series row and shows the title's own number beside the series' name. A film's number is its place in the whole saga.
- **A metadata cache the administrator chooses.** In **Settings > Media > Metadata cache** (also at the setup wizards' services step), choose one of four modes: off, short term (memory), long term (database, the default) or complete. Complete is long term, plus the library's sagas, series and franchises fetched ahead and refreshed by the worker. Set how often answers are refreshed and how long unopened ones are kept, see what is kept and its size, and empty it. Sagas, book series, book and game sheets, game franchises, people, extras, and the sheets of films and series outside the library all go through it. A service's failure is no longer kept until a restart.
- **Sittings shared through Grimmory.** Listening to an audiobook or reading a book in the portal used to send only your position to Grimmory. Each sitting is now sent as a reading session under your own Grimmory account, past sittings included. Another Portalab on the same library, and Grimmory's own statistics, now show it. The portal that sent a sitting does not count it twice when Grimmory gives it back. Household profiles' sittings stay in the portal.

### Closed issues

#### Fixed
- `bug` A book whose description in Grimmory was only a placeholder showed « NONE » as its summary. It now shows no summary until a real one is written.

#### New
- `feat` A title's place in its series, saga or franchise is shown on its page, so members know which one to start with.
- `feat` The administrator chooses how the metadata services' answers are kept: off, short term, long term or complete.
- `feat` Book and audiobook sittings in the portal are sent to Grimmory as reading sessions, so another portal on the same library sees them.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Sittings sent by another portal before this version started before this portal last read Grimmory, so it does not read them again by itself. To pick them up, run a full resync of the Grimmory service once.

---

# v1.23.0

## Portalab v1.23.0 — the phone app grows up

Portalab's phone app (the `/app` web app, installable from the browser) now does most of what the portal does, without sending you back to it. The mini games, your settings, your household profiles and your feedback all open inside the app, in its own look. Support also gets two features: Seerr problem reports and Portalab tickets stay in step, and members can see the problems others have already reported on a title.

<p>
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.23.0/assets/screenshots/phone-games.jpg" alt="The phone app's Games screen: the wheel of the day, the title of the day and every game as a tile" width="260">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.23.0/assets/screenshots/phone-bingo.jpg" alt="The month's bingo card played inside the phone app, two squares ticked" width="260">
<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.23.0/assets/screenshots/phone-feedback.jpg" alt="One feedback opened in the phone app: what was sent, the team's reply, the reward and the ticket it became" width="260">
</p>

### Highlights
- **Every mini game inside the app.** The Games screen shows today's wheel, the Advent calendar in December and the title of the day. Below come every game, the month's bingo and the week's challenges with your progress, a field to type a party's code, and the boards. Solo games, the title of the day, the bingo, the challenges and parties with friends all play under the app's own top bar.
- **A title page that tells everything.** It shows where your request stands, the provider's and the members' ratings, your review and everyone else's, and the full cast with audiobook narrators and their faces. You can report a problem from the page and follow your tickets about the title, poster included.
- **Your settings, the app's way.** Linked accounts, privacy (your data named in your language), notifications and display are now app screens, readable with every theme. Display has a single entry, under « Me ».
- **Household profiles in the app.** Pick who is watching from the faces, with the PIN keypad when there is one, and switch from « Me » with one tap.
- **More of the portal, without leaving the app.** The app now has a person's page, the calendar by month with news, incidents and maintenances, and the incident pages. It also has Mediacards search with the real booster opening, a fuller « My progression », statistics with play streaks, genres as tiles across every kind, and live radio and TV under « Continue ». The assistant's button sits in the tabs, and the service status sheet shows each service's last day, hour by hour.
- **Feedback in your language, and what became of it.** The built-in feedback forms read in your language, on the portal and in the app. Open any feedback you sent to see your answers, the team's replies, the reward and the ticket it turned into.
- **Seerr problems and Portalab tickets kept in step.** A problem reported in Seerr opens a media ticket for the member on the right title. A media ticket opened in Portalab is reported in Seerr under the member's account. Public messages and resolutions go both ways; internal notes never leave Portalab.
- **See what others already reported.** A title's page lists the problems other members opened on it, so the same issue is not reported twice. A permission (members by default) and a setting (everyone's tickets by default) decide who sees them.

### Closed issues

#### Fixed
- `bug` The built-in feedback forms were shown in English whatever the member's language, and a member could not open a feedback they had sent to see what was done with it. Forms now read in the member's language, and each feedback opens with its answers and its follow-up.

#### New
- `feat` Problems reported in Seerr and Portalab's media tickets are kept in step, both ways, with their messages and resolutions.
- `feat` A title's page shows the problems other members already reported on it, under a permission and a setting.
- `feat` The phone app's title page tells where a request stands, with a readable top bar, the ratings, the request's journey and the assistant at hand. From there, the whole app follows the portal: games, settings, profiles, calendar, incidents, people, Mediacards and progression.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Keeping Seerr problems and tickets in step is off by default. Turn on **Keep reported problems in step with Seerr** in the support settings (`support.seerr.sync`) once a Seerr service is set up and members have linked their Seerr account.

---

# v1.22.1

## Portalab v1.22.1 — no more « QueuePool » errors, weekly challenge pictures back

A fix release: the portal no longer runs out of database connections when several pages open at the start of a new day, and the weekly challenges on the Games page show their title's picture again.

### Closed issues

#### Fixed
- `bug` Several pages opened together, the first time of the day or after the cache expired, could fail with « QueuePool limit … reached » and an unhandled request error. Checking a session now uses one database connection at a time.
- `bug` On the Games page, the weekly challenges showed broken pictures once the title's cover had been replaced. They now show the title's current picture, and the challenge's icon when no picture loads.

### Upgrading
- `docker compose pull && docker compose up -d`. Nothing else to do.

---

# v1.22.0

## Portalab v1.22.0 — nine new newsletter looks, sign in with your e-mail, series kept apart from films

The newsletter gains nine e-mail-safe looks, members can sign in with their e-mail address, and a series no longer lands on the film that shares its TMDB or TVDB number. Single sign-on works behind a reverse proxy not yet declared as trusted, and a switched-off Advent calendar disappears from the home page instead of showing « Unavailable ».

### Highlights
- **Nine new newsletter looks** — in **Administration › Communication**, a newsletter can now use Fiches, Cinéma, Écran, Comic, Neon, Pastel, Ticket, Polaroid or Magazine. Every look is built from tables and inline styles only, so it reads the same in Gmail, Outlook and phone mail apps.
- **Sign in with your e-mail** — the sign-in field now reads « Login or e-mail ». An address signs in only when exactly one account holds it, and it shares the login's attempt limit.
- **Who holds the database connections** — if the portal ever runs out of database connections, the error now names the requests, jobs or tasks holding them and for how long; **Administration › Runtime** shows connections held for more than a few seconds.

### Closed issues

#### Fixed
- `bug` A series whose TMDB or TVDB number was also a film's showed the film's details, poster and plays (for example « The Powerpuff Girls » showing « Men in Black »). Films and series are now kept apart, and an hourly job repairs the titles already tangled.
- `bug` Behind a reverse proxy not listed in `TRUSTED_PROXIES`, single sign-on sent an `http://` address back to the provider, which refused it with a redirect URI error. The `https` the visitor came over is now kept.
- `bug` A switched-off Advent calendar or daily wheel showed « Unavailable — Retry » on the home page, even with « hide when empty ». It now shows nothing to display, and is hidden with that option.
- `bug` In **Administration › Engagement**, the per-member XP chart ranked members by their all-time balance instead of what they gained in the period, and hid every other member's name on phones. It ranks by the period's gains and names every member.
- `bug` On phones, a chart with a long legend was squeezed into a thin strip. The legend now takes its own room and the drawing keeps its height.

#### New
- `feat` Newsletter: three new looks — Fiches, Cinéma and Écran — with colours by title type and backdrops.
- `feat` Newsletter: six more e-mail-safe looks — Comic, Neon, Pastel, Ticket, Polaroid and Magazine.
- `feat` Members can sign in with their e-mail address as well as their login.
- `feat` When the database connection pool runs out, the error and the logs say who holds the connections, and the Runtime page shows the longest held.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts). The first hourly media job then repairs any series that had been merged into a film.
- Behind a reverse proxy (Nginx Proxy Manager, Traefik…), set `PORTALAB_TRUSTED_PROXIES` to the proxy's network (for example `172.29.0.0/16`) so that client addresses, sign-in limits and the audit log see the real visitor.

---

# v1.21.0

## Portalab v1.21.0 — a newsletter and its article go together, the web app over plain HTTP

A published newsletter and the article announcing it in the news are now shown as linked, and deleted together when asked. A title opens again in the web app on a portal reached over plain HTTP, and the dashboard's latest news shows the article's own picture.

### Highlights
- **A newsletter and its article, linked** — in **Administration › Communication**, an article announcing a newsletter carries a **Newsletter** badge and the letter an **In the news** badge. Deleting the letter deletes its article too, after a confirmation that says so; deleting the article, alone or with others, offers to delete its letter as well.

### Closed issues

#### Fixed
- `bug` In the web app, opening a title on a portal reached over plain HTTP on the local network showed « This page could not be loaded ». It opens again; the marketplace's product sheet and project funding had the same fault and are fixed too.
- `bug` The dashboard's « Latest news » showed a generated backdrop instead of the article's own picture, and on a phone its icon ran over the date. It now shows the article's picture, as the news page does.
- `bug` A newsletter appeared twice — the letter and the article announcing it — with nothing saying they were linked; deleting the letter left an article whose « read the letter » link led nowhere. They are now shown as linked and deleted together when asked.

### Upgrading
- `docker compose pull && docker compose up -d`, then restart `portalab` and `worker`.

---

# v1.20.0

## Portalab v1.20.0 — act on many items at once, quieter logs

Every list an administrator works through can now be shown as a compact table, with items ticked and acted on together. The logs no longer fill up with warnings when a service asks to slow down or no longer has an item.

![A compact list with two requests ticked, approved or declined together](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.20.0/assets/screenshots/bulk-lists.jpg)

### Highlights
- **Bulk actions everywhere** — in the news desk, members, media requests, moderation, abuse reports, the marketplace catalogue, the wiki, news sources, support tickets, feedback, observability alerts and anomalies, failed jobs, quarantined events, backups, security blocks and quotas, tick the rows and apply one action to all of them. A decision that needs a reason asks for it once, for the whole selection. Members can cancel several pending requests at once.
- **Cards or list** — pages that show cards also offer a compact list; the choice is kept per browser.
- **On a phone** — the list keeps its title and actions on one line with the details beneath, and the bulk actions scroll sideways.

### Closed issues

#### Fixed
- `bug` The logs filled with « provider call failed » and « person lookup failed » warnings when the news feed was opened, and card image jobs repeated the same warning with its full trace every two hours. A service asking to slow down is now waited for or skipped, not retried at once; Hardcover is asked at its allowed pace; an item a service no longer has is not asked for again; the remaining warnings name the service and the reason.

#### New
- `feat` The news desk's compact list ticks articles and publishes, features, archives, restores or deletes them together.
- `feat` Every list acted on in the portal offers a compact table with selection and bulk actions, and a cards/list switch where it shows cards.

### Upgrading
- `docker compose pull && docker compose up -d`, then restart `portalab` and `worker`.

---

# v1.19.0

## Portalab v1.19.0 — delete news articles, a quieter single sign-on

Administrators can now delete news articles and choose how their list looks. The direct single sign-on no longer pushes a signed-out member to the provider's form.

### Highlights
- **Delete a news article** — in **Administration › News**, every article has a **Delete** action with a confirmation: a draft or an archived article is deleted, a published one is taken off the news and deleted by the same click.
- **Cards or list** — the articles are shown as cards (the cover, the actions beside) or as a compact table; the choice is kept per browser.

### Closed issues

#### Fixed
- `bug` With « Sign in straight with the single sign-on » on, a signed-out member was sent to the provider's sign-in form every time. The portal now only checks, without the form, whether the browser is already signed in at the provider: if so, the member is signed in at once; if not, the sign-in page stays, and its button opens the provider's usual sign-in.
- `bug` On a phone, the classic desktop's start button, the starship's gauges and the Red carpet palette's accent fell short of accessibility rules (name for screen readers, touch size, text contrast); they now pass. The Red carpet accent is a lighter red on dark backgrounds.
- `bug` On a computer without a graphics card, some animated ambiences (constellations, glass baubles, soap bubbles, perseids) kept running far below their frame rate and made the page sluggish; they now step down, and switch to their still backdrop when even the lowest step is too slow.

#### New
- `feat` Administrators can delete news articles, and show the articles as cards or as a compact list.

### Upgrading
- `docker compose pull && docker compose up -d`, then restart `portalab` and `worker`.

---

# v1.18.1

## Portalab v1.18.1 — « Continue » in the right order, books finished elsewhere let go

The media home's « Continue » now shows what you opened last first, and a book finished outside the portal leaves it. Two small display fixes found by the nightly checks.

### Closed issues

#### Fixed
- `bug` « Continue » put a media server's old paused titles first, whatever their date: a book read tonight came after a film paused months ago. The shelf is now ordered newest first, all sources together.
- `bug` A book finished without a reading session in Grimmory (finished in another portal, or marked read there) stayed in « Continue » at its old progress; its latest session now takes the book's progress.
- `bug` On a narrow home tile, the title kept for screen readers was widened and read as cut off; it stays hidden at one pixel.
- `bug` In the pocket interface, the small label of the d-pad screen did not have enough contrast; it is now readable (WCAG AA).

### Upgrading
- `docker compose pull && docker compose up -d`, then restart `portalab` and `worker`. Books already stuck in « Continue » after being finished elsewhere: open **Administration › Media › Media overview** and use **Start over** on the Grimmory source, or open the book again.

---

# v1.18.0

## Portalab v1.18.0 — members' own library accounts, password reset, a portal shaped by their interests

Members sign in to Grimmory and RomM with their own accounts, can reset a forgotten password by e-mail when you allow it, and see only the kinds of media they came for. Notifications can be cleared a whole tab at once.

### Highlights
- **Your own library accounts** — members sign in once to Grimmory (and link RomM) with their own account: their reading position and sessions are their own. By default, reading and playing in the portal require it.
- **Password reset by e-mail** — off by default; once e-mail sending is set up, administrators can let members reset a forgotten password with a single-use link.
- **What are you here for?** — the welcome asks it right after the profile, with what the portal holds ticked. The kinds a member leaves out disappear from their library, search, widgets and statistics, and no RomM or Grimmory account is offered when they are not needed.
- **Clear every notification** — after « Select all », one line selects every notification of the tab, not just the loaded page, to mark read, archive or delete.

### Closed issues

#### Security
- `security` Self-service password reset by e-mail: off by default, the same answer whether the account exists or not, a single-use expiring link kept only as a fingerprint, rate-limited, never for the administrator, single sign-on accounts or household profiles; every session is signed out and the member is told by e-mail.

#### Fixed
- `bug` Confirming one's own account link always failed in the welcome; the link now says how it is confirmed (proof, sign-in or administrator), and the proof field only shows where the service can check it.

#### New
- `feat` Members' own Grimmory and RomM accounts, in the welcome and in their settings, with an administrator setting to require them for reading and playing in the portal.
- `feat` The welcome ticks the interests that match what the portal holds, and the e-mail frequency card says plainly what it concerns.
- `feat` Interests are asked before the accounts and filter the member's portal (library, shelves, search, widgets, statistics); they can be changed in Settings › Media accounts.
- `feat` Notifications: select every notification of a tab, not just the loaded page, and act on all of them.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts), then restart `portalab` and `worker`.
- **Reading and playing in the portal now require the member's own library account by default.** Members without one are pointed to the library itself. To keep the previous behaviour, turn off **Own library account required to read** and **Own library account required to play** in the administration settings.
- Password reset stays off until you enable **« Forgot password? » by e-mail**, once e-mail sending and the portal's public address are set.

---

# v1.17.0

## Portalab v1.17.0 — communication rules, API tokens, covers back after a restore

Decide what members receive by default on the portal and by e-mail, see and adjust it on each member's card, call the API from a script with a personal token, and get every cover back after a restore without the images.

### Highlights
- **Communication policy** — under e-mail sending, each kind of notification on the portal and by e-mail: on or off by default, required, forbidden, locked; and the default e-mail digest.
- **A member's communication** — on their card: what applies to them and why (portal default, their choice, required, locked), adjustable by the administrator, or back to the portal's settings in one click.
- **API tokens** — administrators create personal tokens (read-only or full, expiring, revocable) for scripts and diagnoses.
- **Covers after a restore** — the missing ones are found and fetched again, those the portal shows first, with a button to start it.

### Closed issues

#### Security
- `security` Personal API tokens: only administrators, shown once and kept as a fingerprint, read-only by default, created after confirming it is you, never by another token, masked in the logs.

#### Fixed
- `bug` After a restore without the images, covers did not come back (or took days, in no order); they are now checked and fetched again, most visible first, and a cover shown while missing heals itself.
- `bug` The default e-mail digest setting was ignored; the portal's default now applies to members who have not chosen.

#### New
- `feat` Communication policy for every member (defaults, required, forbidden, locked per kind and channel; default digest) and a member's communication on their admin card, adjustable by the administrator.
- `feat` Personal API tokens for administrators (Authorization: Bearer).

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts), then restart `portalab` and `worker`. After a restore without the images, open **Media › Media overview** and use **Check and fetch the missing covers**.

---

# v1.16.1

## Portalab v1.16.1 — quieter monitoring, members created your way

Fixes seen on a real installation after v1.16.0: no more false alarms or crashes from lost pictures, readable component names, and members made from service accounts are simply created — or invited, as you choose.

### Highlights
- **Create or invite** — when making members from service accounts (proposals or the manual screen), choose **Create them directly** (active at once, nothing sent) or **Invite them** (an activation link, e-mailed when the portal sends e-mails).
- **Activate** — an invited account can be made active at once from Members, without waiting for its e-mail.

### Closed issues

#### Fixed
- `bug` A profile picture lost on disk (a backup restored without its files) crashed the request; it is now a clean "not found" and the initials show.
- `bug` Observability reported tiny slowdowns (30 ms instead of 8 ms) and short syncs as problems; slowdowns now need responses over 1 s and long syncs over 5 minutes (both adjustable), and an undecided anomaly not seen for a day resolves itself.
- `bug` Components were listed as `sync:<id>` and removed services stayed listed; they now go by their names and removed ones leave within the hour.
- `bug` Modules without a technical check showed "Unknown"; they now read "Not followed".
- `bug` Anomaly actions, detectors and severities were English-only; they are translated.
- `bug` Members created from service accounts were left "Invited" (a verification e-mail sent, deleted after 72 h if unused); they are now active at once unless you choose to invite them.

### Upgrading
- `docker compose pull && docker compose up -d`, then restart `portalab` and `worker`. Members already left "Invited" can be activated from **Members** with **Activate** (before their link expires).

---

# v1.16.0

## Portalab v1.16.0 — see how the portal runs, and who is who across services

A media overview and a runtime page for the administrators, alerts when the portal itself goes wrong, and
members proposed from the accounts that belong to the same person across the services.

### Highlights

- **Media overview** (*Media › Media overview*): titles of each kind and their covers, how well they are
  identified (TMDB, TheTVDB, IMDb, IGDB, Hardcover, ISBN…), what each service brings, the synchronizations
  running and their history, the covers still being fetched, the media cards, and the play history of each
  service — the former « History and metadata » page is part of it.
- **Runtime** (*Operations › Runtime*): the web server and each worker with their memory, CPU, event loop
  and database connections, the job queues, the jobs running and failing (their error, their log lines,
  **Retry**), each kind's last success and next run, the latest warnings and errors of each process. The
  Control Center shows the workers and the backlog, and asks you to look when no worker answers.
- **Alerts for the portal itself**: a new error, a job given up on, the worker stopping — in the portal and
  by e-mail (each administrator chooses), each kind and an hourly limit set in the configuration.
- **Proposed members**: the service accounts screen opens on the accounts that look like the same person
  across services, each to create as a new member or to link to an existing one — edit, tick, apply.

### Closed issues

#### Fixed
- `bug` On a phone, a long member name in the service accounts list pushed every value off the screen —
  the cards fit the screen now.
- `bug` Former Plex accounts (friends the server is no longer shared with) were listed and proposed like
  current ones — they are told apart, left out of the proposals and hidden unless asked for.

#### New
- `feat` Members proposed from the accounts that look like the same person across services, edited before
  being applied; the manual screen stays under *Advanced*.
- `feat` A media overview: kinds, metadata coverage, services, synchronizations and their history, covers,
  media cards and play history.
- `feat` A runtime page: processes and their resources, job queues, failed jobs with Retry and their log
  lines, latest problems; a Control Center panel.
- `feat` Alerts to the administrators for new errors, jobs given up on and the worker stopping (portal
  and/or e-mail, configurable).

#### Improved
- `improvement` An error not seen for 30 days resolves on its own, a job given up on weeks ago no longer
  degrades the portal's health, and optional notification texts no longer count as missing translations.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts). Restart both
  containers (`portalab` and `worker`) so each process starts telling how it runs.

---

# v1.15.1

## Portalab v1.15.1 — a reset you can follow, an import that leaves nothing behind

Two fixes around starting again: the portal reset now shows its progress while it empties the data folders,
and a portal that imports a backup no longer keeps the services of the portal it replaced.

### Highlights

- **A reset you can follow.** Each data folder is emptied file by file: the progress shows its files
  counted, then going (« media: 12,000 of 26,742 files »), and the bar moves within each folder.
- **An import that leaves nothing behind.** As soon as a backup is brought in, the server reads its
  settings and services again, and the worker does within a minute. A service of the former portal is no
  longer listed under a bare id on *Members › Service accounts*.

### Closed issues

#### Fixed
- `bug` After a backup was imported, *Members › Service accounts* could list a service of the former portal
  under a bare id, with its accounts « not linked », until both containers were restarted. The server takes
  the imported services and settings in at once, the worker within a minute, and the services no longer
  stored are dropped. The end of the import says why both containers are still restarted (the plugins).

#### Improved
- `improvement` The portal reset stayed at 0% for minutes while it emptied large data folders. It now shows
  each folder's files going, and says that a large folder on a slow disk (an Unraid array) takes minutes.

### Upgrading
- `docker compose pull && docker compose up -d` (no migration in this release).

---

# v1.15.0

## Portalab v1.15.0 — the operator console, and the portal's data in one place

The server's command line becomes a toolbox for whoever runs Portalab. It shows how the portal stands and
handles the background jobs, the connected services, the members and their sessions, e-mail and backups.
An Admin who forgot their password, or lost their phone, gets back in from there. In the administration,
*Data & backups* now gathers the backups and both resets.

```text
$ docker exec -it portalab portalab status
Portalab 1.15.0  ·  PostgreSQL 16
Migrations   up to date
Worker       alive (last job 2026-12-07 19:06)
Portal       operational
Services     19 connected, 0 down
Dead jobs    0
```

### Highlights

- **The portal's state at a glance.** `status` shows the version, the database, the migrations, whether
  the worker picks jobs up, the open problems and the services that are down. It exits with 1 when
  something needs you.
- **Services.** `services list` shows each connected service with its state, health, availability over
  24 hours and last synchronization. `services test` checks a connection without storing anything.
  `services sync` synchronizes a service now.
- **Background jobs.** `jobs list` shows each kind of job with its last and next run and its failures.
  `jobs failed` shows the jobs that failed, with their error. `jobs retry` queues dead jobs again, and
  `jobs run` runs a periodic job now.
- **Upkeep.** `search reindex` rebuilds the search index and `images retry` fetches again the covers that
  failed. `gamification recompute` recomputes the levels and the leaderboards. `retention run` deletes
  what is past its retention period.
- **Members and sessions.** List, suspend and reactivate members (never the Admin). See a member's open
  sessions and sign one member, or everybody, out.
- **The Admin locked out.** `admin show` gives the Admin's login. `admin reset-password` sets a new
  password, and `admin mfa-off` turns two-step verification off when the phone and recovery codes are lost.
- **E-mail and backups.** `email test` sends a test e-mail with the current settings. `archive list` shows
  the backups, and `archive prune --keep N` deletes all but the newest ones.

- **Data & backups.** The *Backups* page becomes *Data & backups*: save and download the portal, how to
  restore it, then a danger zone with every member's progression back to zero and the portal reset. The
  *Version* and *Engagement* pages link there.
- **A cleaner fresh start.** Resetting every member's progression also clears the community feed's lines
  about it (achievements unlocked, levels reached, quests completed). The projects proposed stay.

Reading commands change nothing and take `--json`, for a script or Home Assistant. Commands that change
something act as the system and are written to the audit log. Bulk and destructive ones ask to be confirmed
(`--yes` in a script). No secret is printed, and no password is ever typed on the command line.

### Closed issues

#### Fixed
- `bug` A plugin's data (forum topics, messages, playlists…) was lost when a backup was restored into a new
  portal. It is now kept aside and loaded back as soon as the plugin is turned on again, or at startup when
  it already is.
- `bug` The parity check banner did not come back after Unraid restarted: since a reboot, Unraid's API can
  keep reporting the state it had at boot. The connector now also reads Unraid's « Parity-Check started »
  notice and estimates the progress from the last complete check.
- `bug` The TMDB and fanart.tv pictures were downloaded again after every restart, and the stored copies
  were never reused or removed. They are reused now, and the ones unused for two months are deleted.
- `bug` On a phone, a widget in a narrow cell no longer shows its title one letter per line next to its
  « N new » pill.
- `bug` A portal restored from a backup saved without the images showed missing covers for days, because
  they came back 300 an hour. Every missing cover is now fetched again as soon as the worker starts. Two
  folders (the extras' stills, the support tickets' attachments) now follow the parts they belong to, and
  members' personal-data exports no longer go into backups.
- `bug` After every member's progression was reset, their profiles still listed the quests completed and the
  achievements unlocked before: those lines of the community feed go with the progression now.
- `bug` A guided tour's bubble could stick out past the right edge of a computer screen. It is now placed
  from its final size, not from its size while it appears.

#### New
- `feat` The backups, the progression reset and the portal reset gathered in *Administration › Data &
  backups*.
- `feat` An Admin who forgot their password sets a new one from the server's command line.
- `feat` Console commands for the portal's state and its services: status, list, connection test.
- `feat` Console commands for the background jobs: list, failures, retry, run now.
- `feat` Console commands for upkeep: service sync, search reindex, covers, levels and leaderboards,
  retention.
- `feat` Console commands for members and sessions, and for the Admin's login and two-step verification.
- `feat` Console commands for a test e-mail and for listing and pruning backups.

#### Documentation and tooling
- `doc` The README, the Docker Hub page and the getting-started guide present the console. The getting-started
  guide also explains how an Admin who is locked out gets back in.

### Upgrading
- `docker compose pull && docker compose up -d`. Nothing else to do: no migration in this release.
- The commands run in the Portalab container: `docker exec -it portalab portalab <command>` on a running
  portal, or `docker compose run --rm portalab <command>`. `portalab --help` lists them all, and
  *docs/admin/operations.md* explains each one.
- Whoever can run these commands can already read the portal's database and key. Keep the server's shell,
  its Docker access and any tool holding the Docker socket (Portainer…) to the people who administer it.

---

# v1.14.0

## Portalab v1.14.0 — chapters at hand, and a fresh start for the progression

Every player has its chapters at hand: the previous and next ones, and their list, for a film, an
audiobook or a book. The « playing now » widget shows what members play in the portal itself: books,
audiobooks, the radio and live TV. Administrators can reset every member's progression to zero, after a
backup and a confirmation.

![A film in the portal's player: the chapter being watched in its bar, the previous and next chapters, the chapters' list open](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.14.0/assets/screenshots/player-chapters.jpg)

### Highlights

- **Chapters in the film player.** The chapter being watched is named in the player's bar. Two buttons
  (or the `,` / `.` and Page Up / Page Down keys) go to the previous and next chapter. A « Chapters »
  button opens their list, with a picture and start time for each, the current one marked.
- **Chapters in the audiobook player.** Chapter marks on the progress bar, and a « Chapters » list showing
  where you are (« 3 / 10 ») and each chapter's length. Tap a chapter to go to it.
- **Chapters in the book reader.** Under the page, the chapter being read, with the previous and next
  chapter on either side. Its name opens the contents, the current chapter highlighted. The progress bar
  marks where each part begins (EPUB and PDF).
- **Everything that plays in « Playing now ».** Besides the media server's sessions, the widget shows the
  books being read, the audiobooks and radio being listened to, and the live TV channels watched in the
  portal, each with its cover. A new *What plays* setting picks all of it, or only video, audio or reading.
- **Reset every member's progression.** *Administration → Engagement* has a « Danger zone » card. It
  shows what the reset would erase: members, XP, Coins, items, achievements and cards. To confirm, the
  administrator types RESET (or RÉINITIALISER), their password and a passphrase. A full backup is saved
  first, encrypted with that passphrase. The progression is then erased in a single step, and the action
  is written to the audit log. Accounts, services, media and settings are kept.

![The book reader: its contents open, the chapter being read under the page](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.14.0/assets/screenshots/reader-chapters.jpg)

<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.14.0/assets/screenshots/phone-audiobook-chapters.jpg" alt="The phone app's audiobook player: chapter marks on the progress bar, the chapters' list open" width="320">

![Resetting every member's progression: what will be erased, the word, the password and the backup's passphrase](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.14.0/assets/screenshots/progression-reset.jpg)

### Closed issues

#### Fixed
- `bug` On a phone, *My progression* and the engagement administration no longer slide sideways when the
  operations journal shows a campaign's gain.
- `bug` Animated backgrounds adjust to a slow device within two seconds instead of staying jerky. The
  nightly regression run now finishes on a test machine without a graphics card.

#### New
- `feat` Every player has its chapters at hand: previous and next chapter, and their list, for a film, an
  audiobook or a book, with the current chapter shown.
- `feat` « Playing now » shows books, audiobooks, the radio and live TV played in the portal, with a filter
  by kind of media.
- `feat` Administrators can reset every member's progression to zero after a backup and a confirmation.
  This covers XP, levels, Contribution, Coins and shop purchases, achievements, quests, streaks, cards and
  boosters.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- The reset needs the database role Portalab connects with to own its tables, which is what the provided
  Compose file sets up. The reset's backup goes with the others, under *Administration → Backups*. It can
  only be restored in full, on a new portal.

---

# v1.13.0

## Portalab v1.13.0 — live TV, with the other media

The media server's live TV channels come into the portal: Plex Live TV and its tuner (Tunarr, or any device
Plex's DVR knows) — watched in the portal's own player, with a TV guide of every channel, in the phone and TV
apps too. The administrator opens it and chooses the channels members are offered.

![The Media page: the radio, then the live TV channels — what each shows now, how far it is, what comes next](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.13.0/assets/screenshots/live-media.jpg)

### Highlights

- **Live TV with the other media** — a row of the Media page (and of the apps' home and media screens): each
  channel's logo, the programme on air with its picture, how far it is, what comes next.
- **The TV guide** — every channel, hour by hour, a line where it is now; a programme chosen tells what it is
  (its picture, times, length, rating, summary), its channel one click away.
- **A channel in the portal's player** — the same stage and controls as a film's (its volume remembered), the
  programme on air in its bar, the previous and next channels (a remote's channel keys), and the player's own
  guide: this channel's programmes with their times, length and picture, and every channel to move to.
- **On the phone and the TV** — the channels on the phone app's home, beside the radio, and first on the TV's
  home; the TV's remote zaps with up and down and opens the guide with right.
- **The phone app's home** — six shortcuts: ask for a title, the agenda, the games, the news, help and my
  statistics; the radio in the media tab too.

![The TV guide of every channel, a programme chosen](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.13.0/assets/screenshots/live-guide.jpg)

![A channel in the portal's player, its guide open](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.13.0/assets/screenshots/live-player.jpg)

<img src="https://raw.githubusercontent.com/sharkhunterr/portalab/v1.13.0/assets/screenshots/phone-live.jpg" alt="The phone app's home: the radio, the live TV channels, the shortcuts" width="320">

### Closed issues

#### New
- `feat` Live TV in the portal: the media server's channels (Plex Live TV and its tuner) with the other
  media, a TV guide of every channel, a channel in the portal's player with its own guide, in the phone and TV
  apps; opened and channels chosen by the administrator.

#### Improved
- `improvement` The phone app's home: the live TV channels beside the radio, six shortcuts (one way to ask for
  a title, the agenda, the games, the news, help, statistics); the radio in the media tab.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Live TV is off after the upgrade: it needs Plex's Live TV & DVR set up with a tuner (an HDHomeRun, or
  Tunarr seen as one). Switch on *Settings → Media → Live TV*, then choose the channels members are offered in
  the same tab. Members watch as the Plex server's own account; household profiles held to restrictions are
  not offered it.
- The tuner announces how many channels can be watched at once (Tunarr: *Settings → HDHR → Tuner count*).

---

# v1.12.0

## Portalab v1.12.0 — the Media Center apps, in beta

The library gets two apps of its own, in beta: a phone app (`/app`) and a TV app (`/tv`), with the same
account, the same library and the same « Continue » as the portal. « Discover » ranks what is trending,
popular, timeless and in season, and news and wiki pages can be laid out as cards.

### Highlights

- **The phone app, in beta** (`/app`) — five tabs (today, media, community, play, me) held in one hand: the
  library's films, series, books, audiobooks and games played in its own players, « Continue » with its real
  progress, the calendar with posters, episodes and genres, requests, the server's state, the community, the
  statistics as the portal's, the shop as the portal's showcase with each product's preview, support tickets
  with everything the portal shows, and every personal setting.
- **The TV app, in beta** (`/tv`) — driven with the arrows and OK: large posters, « Continue » first, the
  library's trending and timeless titles, a series' episodes, the radio, searching from the sofa, and who is
  watching.
- **Opening the apps** — a beta the administrator opens (*Settings → Media → Media Center apps (beta)*, off by
  default): members who may watch then find « Beta · Phone app » and « Beta · TV app » in the avatar menu and
  on the phone menu's profile card; switched off, the links are gone and `/app` and `/tv` are not opened.
- **« Discover »** — trending, popular, timeless and seasonal titles of every kind (films and series from
  TMDB, books and audiobooks from Hardcover, games from IGDB), with what the library already holds.
- **Richer news and wiki pages** — a callout's own title (`> [!TIP] Free for you`), the portal's icons in a
  text (`:icon-film:`), lists shown as cards side by side (`::: cards`), and an article's first image as its
  cover on the lists.

### Closed issues

#### Fixed
- `bug` After an upgrade that brings a connector a new capability, the portal could start with no connected
  service at all until it was restarted again: the services are now provided at the first start, and a
  failure to provide them is logged.
- `bug` On a tablet held upright, the Observatory's planisphere covered one of its sections with its panel:
  the panel now goes under the chart until the screen is wide enough for both.

#### New
- `feat` A Media Center, in beta: the library as a phone app and as a TV app, opened from the avatar menu
  once the administrator switches them on.
- `feat` « Discover » in the phone app: trending, popular, timeless and seasonal titles of every kind.

#### Documentation and tooling
- `doc` The nightly regression matrix keeps its report (screenshots, each error's context, the summary)
  within the size the CI accepts — it was refused whole when a test failed.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- « Discover » ranks the kinds whose database is connected: TMDB (films, series), Hardcover (books,
  audiobooks), IGDB (games). The new ranking capability is enabled on those services by itself.
- The phone and TV apps are a beta, closed after the upgrade: switch on *Settings → Media → Media Center apps
  (beta)* to open them. The portal stays the place for settings, the dashboard, the wiki and the
  administration.

---

# v1.11.1

## Portalab v1.11.1 — v1.11.0, published

v1.11.0's release pipeline stopped on a test that did not know the sign-in page now asks for its background;
this release is v1.11.0 as described below, with that test brought up to date.

### Closed issues

#### Documentation and tooling
- `doc` The sign-in page's end-to-end test allows its background, as the server does.

### Upgrading
- `docker compose pull && docker compose up -d`; see v1.11.0 below.

---

# v1.11.0

## Portalab v1.11.0 — a sign-in page of its own, and who watches what

The sign-in page now shows a wall of the library's posters — or an animated background of the visual packs,
the administrator's choice or a member's own. « Playing on the server » can name who watches, the base
catalog holds the newest widgets, and setting up the single sign-on says what the provider needs.

### Highlights

- **A sign-in page background** — by default a wall of the library's posters drifting behind the card: every
  kind of media (films, series, books, audiobooks, games, albums), as many of each, never a title rated 16 or
  more; a neutral background without a media server. The administrator may choose the neutral background or
  any animated background of the visual packs (*Settings → General*).
- **Your own sign-in background** — a perk of the shop (3000 Coins, from level 15): choose one of the animated
  backgrounds you own; the devices you sign in on show it.
- **Who watches** — a setting of « Playing on the server » sold in the shop (and in the « Server room » pack):
  the name of the member beside each title, unless they hide it in their privacy settings.
- **The single sign-on set up in one read** — the redirect URI and launch URL to copy, the client type, the
  scopes, the signing key and the subject mode, shown in the settings and the setup wizard.

### Closed issues

#### Fixed
- `bug` A wrong single sign-on provider address answered « Internal error »: the sign-in page now says the
  single sign-on is not working, and the log says why (the address, the provider out of reach, another
  issuer). The provider's discovery address pasted whole is accepted too.

#### New
- `feat` The sign-in page's background: a wall of the library's posters, a neutral background or an animated
  background of the visual packs; a member's own with a perk of the shop.
- `feat` « Playing on the server » can name who watches (a widget option of the shop, in the « Server room »
  pack too), as each member's privacy allows.
- `feat` The playback state in its colour in « Playing on the server »: playing green, paused amber, loading
  blue.
- `feat` The base catalog sells the newest widgets — Storage, Live chart, Shuffle, Radio, Leaderboard, My feed
  — and the sign-in background perk (each can be given instead: take it off sale).
- `feat` The single sign-on settings show what to enter at the provider (redirect URI, launch URL, client
  type, scopes, signing key, subject mode).

#### Documentation and tooling
- `doc` *Putting Portalab on the internet*: the provider's set-up table, the verified e-mail mapping, and what
  the sign-in page shows without a session.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- The sign-in page shows the library's posters to every visitor by default (no title rated 16 or more): choose
  *Neutral* in *Settings → General* to keep the library private.
- The new products come with a new installation's catalog; on an existing portal, add them in the shop's
  administration (*Your own sign-in background*, the widgets, *Who watches*) if wanted.

---

# v1.10.2

## Portalab v1.10.2 — ready for the internet behind Authentik

Authentik can now stand in front of every page and sign members in without a click; the actions that reach
beyond the portal (plugins, backups, services, outbound connections) ask to confirm it is you; sessions are
shorter and listed in *My account*. A watch party keeps each member's restrictions and privacy.

### Highlights

- **Sign in straight with Authentik** — with Authentik's forward-auth in front of the portal, the sign-in page
  goes to Authentik by itself: signed in there, signed in here. Signing out stays possible, and the portal
  password stays reachable at `/login?local=1`.
- **Confirm it is you** — installing a plugin, creating or downloading a backup, adding or changing a service,
  and the security, single sign-on and session settings ask for the password, an authenticator code or a new
  Authentik sign-in when the last proof is more than 5 minutes old; the action then goes through by itself.
- **Your sessions** — *My account → Sessions* lists where the account is signed in; sign one device, or every
  other one, out.

### Closed issues

#### Security
- `security` A stolen session alone no longer reaches the plugins, the backups (which hold every secret), the
  services or the outbound and sign-on settings: the holder proves who they are again.
- `security` A second Authentik account carrying a linked member's e-mail can no longer take that member over.
- `security` A sign-in through Authentik riding on an older Authentik session does not count as a proof.
- `security` Managing the configuration, the plugins, the modules and the services is reserved to the Admin.
- `security` Sessions last 3 days without activity and 14 days at most; the Admin's, 1 day without activity.
- `security` Viewing boosters need half of the film or season actually watched (skipping to the credits gives
  none; two evenings add up); an optional daily share for the administrators (none by default).
- `security` A watch party applies each member's restrictions when they read it, is closed to those who
  declined or left, never lists anonymous members, and its preview no longer tells an invitee's history or a
  child's age limit.

#### New
- `feat` Sign in straight with the single sign-on (a setting); sessions listed and signed out in *My account*.
- `feat` An *Authentication* area in the settings: the single sign-on in the order it is set up, the sessions
  and the passwords.
- `feat` The setup wizards set up Authentik (with the direct sign-in) and end with a *Security* step: two-step
  verification for the Admin, the outbound allow-list, the backups.

#### Documentation and tooling
- `doc` *Putting Portalab on the internet*: Authentik's forward-auth, the direct sign-in, the proof of who
  holds a session, an updated checklist.

### Upgrading
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Sessions opened before the upgrade follow the new, shorter limits.
- Behind Authentik's forward-auth: turn on *Settings → Authentication → Sign in straight with the single
  sign-on*.

---

# v1.10.1

## Portalab v1.10.1 — widgets that fit every block, a bottom bar on phones, livelier e-mails

The dashboard's widgets now fit the block they are given — narrow, wide, short or tall — with nothing cut
and no empty band; Portalab's own themes put the navigation in a bottom bar on a phone. Level-up and shop
e-mails tell the moment; a newsletter's article wears its posters; the campaigns page lists every campaign.

![The dashboard on a phone: the bottom bar, the Advent calendar, compact incidents and campaign rows, the server and storage widgets](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.10.1/assets/screenshots/phone-widgets.jpg)

### Highlights

- **A bottom bar on phones** — Portalab's themes (dark and light) put Home, Search, Notifications and the
  Menu in a bottom bar, as the Pain d'épices universe does; the bar and the header are opaque.
- **Widgets that fit their block** — the Advent calendar (today's door and the week in a small block, every
  door sized to the block in a large one, the day's word where it fits), the server (its name, system and
  uptime on one line, gauges that grow with the block), the storage (disks that fill the block), and on a
  half-width phone block the incidents, the campaign (its name, days left, its window's progress) and the
  latest news (the latest article as its cover).
- **Livelier e-mails** — a level-up says the level reached over the previous one, the progress to the
  next, how long it took against the level before, what it gave and what it unlocked (gifts, achievements,
  shop items now available); a purchase shows the product as a card and the price with its reduction —
  with Portalab's own icons.

![Level-up and purchase e-mails](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.10.1/assets/screenshots/emails.jpg)

- **The campaigns page** — every campaign, running, coming up or over, as a card (dates, days left, its
  boosts) opening its page.

![The campaigns page: running, coming up, over](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.10.1/assets/screenshots/campaigns.jpg)

- **A newsletter's cover** — an article that is a newsletter shows a tilted wall of its posters with its
  title, in the news, on its page and in the latest-news widget.

![Newsletter covers in the news](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.10.1/assets/screenshots/newsletter-covers.jpg)

- **A compact « Continue »** in the shop — every title in progress on a slim row, many in a small block.

### Closed issues

#### Fixed

- `bug` The campaigns page showed each running campaign in full, as its own page does, and never the
  campaigns to come or over; it lists them all briefly, each opening its page
- `bug` On a phone, half-width blocks cut the incidents, campaign and latest-news widgets to a few letters;
  they read whole
- `bug` The server widget's last line was cut, and in a narrow block half its gauges went off the block;
  the storage widget cut a disk row at the bottom and left empty bands; both fit every block
- `bug` The Advent calendar widget showed a square box inside its frame, and cut its doors or left empty
  bands once resized; it fits every shape
- `bug` The radio widget on a single row touched the block's edges
- `bug` A service turned « degraded » for a minute on a single slow answer, and its « recent errors »
  counted weeks back; slowness counts once it lasts, and recent errors are this week's

#### New

- `feat` A newsletter's article cover: its posters as a tilted wall, its title over it
- `feat` Portalab's themes put the navigation in a bottom bar on a phone
- `feat` A compact list look for « Continue », in the shop
- `feat` Livelier level-up and purchase e-mails: the progress, the time taken against the level before,
  the rewards and what was unlocked; the product as a card and the reduction; Portalab's own icons

#### Documentation and tooling

- `doc` The nightly regression no longer fails on two screen-time tests run just after midnight UTC

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts); nothing
  else to do.

---

# v1.9.1

## Portalab v1.9.1 — choose a film together, a Christmas season, a harder or easier ciné-mot

**« What are we watching? »** — start a watch party, invite members and your household's profiles, and
everyone swipes the same films or series from the library until you match. **A Christmas season**: an
Advent calendar with a door a day, campaign objectives badged everywhere, and a campaign that lends its
Christmas interfaces and animated backgrounds for free while it runs. **Ciné-mot at three levels**, with
clues won by the letters you find.

### Highlights

- **Watch parties** (*Media › What are we watching?*, also from the Games hub):
  - films or series, only what the libraries hold, filtered by genres, countries, years, ratings and
    duration, with presets;
  - invite members and your household's profiles; a screening date ends the party;
  - unanimity by default or a majority; the matches (or the best-liked titles) are the result, with cards
    showing the full poster, genres, age, score and main cast;
  - each profile's age and title restrictions apply to the pool, and votes stay secret until a match.
- **Advent calendar** — a door a day in December on the Games page, on the campaign page and as a Christmas
  widget that fits every size (the whole calendar once tall enough, opened doors in gold):
  - coins, XP, shop items, Mediacards boosters; bigger gifts on the 12th and the 24th;
  - a new random draw every year, set by the administration (gift pool, fixed days, catching up on missed
    doors, 24 or 25 doors) with a preview, and little anecdotes written by the administration, on or off;
  - members who chose « just the media » see no calendar, and those without the cards get coins instead.
- **Campaign objectives** — badged with their campaign wherever they appear (quests, *My progression*,
  operations), named in the journals under « Campaign objectives », and detailed on the campaign page.
- **A campaign lends looks** — interfaces and animated backgrounds free for its members while it runs,
  taken back afterwards unless won or bought; Appearance and the shop say « free until … », the campaign
  page lists them, and the campaign editor sets them along with its Advent calendar.
- **Christmas looks** — the Christmas interface reworked (« Le marché de Noël »); three new HD animated
  backgrounds (glass baubles, a snowy street at dusk, Santa's workshop) in the HD Christmas pack; two
  example extension packs: *Noël boréal* (HD, a Christmas-tree menu and presents drifting in the night)
  and *Pain d'épices* (light).
- **Ciné-mot** — easy, normal or hard, chosen before the first guess; letters found earn points that unlock
  clues; the score is multiplied by the level so the boards stay fair.
- **Mediacards** — a content's boosters each time it is watched to the end, a film seen again too, with no
  daily limit (one viewing told by two media servers still counts once).

### Closed issues

#### Fixed

- `bug` A ciné-mot game gave no XP or coins (its event was held in quarantine), and releasing a held event
  credited nobody; games are credited, and a released event keeps its member and its deduplication key
- `bug` A sync that died mid-way left its service « running » forever, never synced again; it is picked up
  at the next run
- `bug` The HD ambience « Stirred paint » looked blurred, and ambiences never won back their sharpness after
  a busy moment; it is sharp, and ambiences recover once frames are on time again
- `bug` Saving an AI tool server (MCP) whose address held control or non-ASCII characters failed with an
  internal error; such an address is refused with its reason

#### New

- `feat` Watch parties: choose a film or a series together by swiping
- `feat` Ciné-mot at three levels, with clues unlocked by the letters found
- `feat` A Mediacards booster each time a film is watched to the end, even seen before
- `feat` No daily limit to a content's boosters
- `feat` Campaign objectives: a campaign badge, named in the journals, shown on the campaign page
- `feat` An Advent calendar: a door a day in December, set by the administration, with a Christmas widget
- `feat` Campaigns lend interfaces and animated backgrounds for free while they run, said in Appearance and
  in the shop
- `feat` Christmas looks: an HD universe (Noël boréal) and a light one (Pain d'épices) as extension packs,
  three HD Christmas animated backgrounds, the Christmas interface reworked

### Upgrading

- v1.9.0 was tagged but never published (its release pipeline found the MCP address error above); v1.9.1
  is the release, and brings everything listed here.
- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- To use the Christmas season: in *Administration › Campaigns*, edit your Christmas campaign — turn its
  Advent calendar on and pick the interfaces and animated backgrounds it lends. The two example packs are in
  `examples/visual-packs/` and are imported like any visual pack.

---

# v1.8.0

## Portalab v1.8.0 — support tickets that reach the right person, follow any title, a lighter server

**Support tickets now reach whoever handles them**: the assignee hears of every new ticket and of every
move on it, the team's queue counts what is waiting, and an automation can hand each new ticket to someone.
**Follow any title** — a film, a book, an audiobook, a game, an album — not only a series. **The server and
the worker run much lighter**: tens of thousands of useless calls a day are gone, and CPU and memory drop.

### Highlights

- **Support, for the team**:
  - the assignee is told when a ticket is handed to them, then of every reply, internal note, attachment
    and change of state by someone else;
  - the queue's tabs carry the number of open, in-progress and waiting tickets;
  - each ticket in the queue says who opened it, when, and who handles it;
  - the thread says whom a ticket went to, who handed it over, and when an automation did it.
- **Support, for members** — the thread reads « Assigned to the team »; the administrator may show the
  assignee's name instead (*Administration › Settings › Communication*).
- **Assign new tickets automatically** — a new automation action, *assign a ticket*, and a ready-made
  template, « New ticket: assign it to me », offered among the automation templates and never installed on
  its own.
- **Follow any title** — « Follow » on every work's page; *My feed* lists them as « Titles », and a title
  followed before the library has it is announced when it arrives.
- **Sheets of titles the library lacks** — a film's, a series' or a game's sheet shows its videos and
  pictures and is laid out like a library title's page; a requested book or game follows its request's
  journey, and a game's request asks for its platform.
- **A balanced bingo card** — reading, playing and listening weigh like watching, only with what members
  really do, and other squares each month.
- **A lighter server** — one minute after a restart on a real portal: 230 → 27 database transactions per
  second, worker CPU 28 → 6 %, PostgreSQL 12 → 4 %, web process memory 630 → 232 MB. A missing cover is
  tried again once a day instead of every hour, and the job table's health check reads an index instead of
  the whole table.

### Closed issues

#### Fixed

- `bug` Renaming a ticket type failed with « The request is invalid. — [object Object] »; a type saves, and
  a refused form in any administration editor names the field and the reason
- `bug` The ticket thread said « Assignment » without telling whom; it names the assignee, who handed the
  ticket over, and when an automation did it
- `bug` On a phone, *My progression*'s gains chart and level-up cards overflowed their card; they stay
  inside it
- `bug` On a phone, the page widened sideways and the level-up sheet sat off-centre; premium ambiences were
  blurred on older phones — the page keeps its width and ambiences their sharpness
- `bug` The daily wheel widget did not fit its size and was cut; it fits its block, with words only where
  there is room
- `bug` The household dashboard's flame showed a different streak from *My progression*; it is the same
  number everywhere
- `bug` The header search showed one result per media type, and calendar items lost their series, poster,
  kind and day; three titles per type with their totals, and calendar items keep them
- `bug` A game's sheet outside the library was laid out unlike a library game's page; it uses the same
  blocks, videos and pictures
- `bug` « Recently requested » missed a book's or a game's cover, age rating and link, and « With the team »
  was unclear; they show, and the step reads « Searching »
- `bug` A requested game or book had no journey on its sheet, and a game's platform was neither asked nor
  shown; both are there
- `bug` The Seerr sync asked Seerr again for every request's title every hour (about 32,000 useless calls a
  day); a title is kept across syncs
- `bug` The visual packs refresh used about 400 MB of memory and 1.6 s at start; it now reads only what it
  needs (471 → 93 MB)

#### New

- `feat` The assignee of a ticket is told of it and of every action on it; the queue counts its states, and
  its tickets say who opened them, when, and who handles them
- `feat` A requester reads « Assigned to the team » by default, or the assignee's name if the administrator
  chooses
- `feat` An automation can assign a ticket, with a « New ticket: assign it to me » template
- `feat` Follow any title: a film, a book, an audiobook, a game, an album — not only a series
- `feat` A film's or series' sheet outside the library shows its videos and pictures carousels
- `feat` A bingo card with every kind of media, balanced, realistic and different each month

#### Documentation and tooling

- `doc` The README tells the story behind Portalab, how it is built with AI, and draws its architecture

#### Improved

- `improvement` Arranging dashboard widgets no longer lags on older phones
- `improvement` The worker's event dispatch no longer opens about 230 transactions a second when idle
- `improvement` Outbound HTTP requests no longer fill 85 % of the stored logs

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts); nothing
  else to do.

---

# v1.7.0

## Portalab v1.7.0 — every age rating a title has, trailers and galleries, statistics you can trust

**A title's classification, in full**: every release's rating (cinema, TV, platforms, discs), France's CNC
decision and its warning, and the countries the administrator adds, so a household profile follows the
rules you choose. **Title pages gain trailers, featurettes and picture galleries.** **The statistics were
checked against their sources**: they now give honest figures, show the previous period in grey on every
chart, and use My media's look.

### Highlights

- **Age ratings, every one of them** — a title's page has a *Classification* block: the age a profile is
  held to and why, the CNC's decision with its warning, then each country's releases, folded under the
  portal's own country. The administrator picks the order ratings count in and other countries whose
  ratings count too.
- **A profile's rules, as fine as you want** — per profile:
  - read ratings as the portal does, as the strictest of every country, or as their average (recommended);
  - add other countries;
  - avoid titles carrying a warning (violence, fear, language, drugs, sex…);
  - ban TMDB keywords.

  Request shelves, search and « Recently requested » are rated the same way. A profile's shelves now fill
  past the titles it may not see.
- **Trailers, featurettes and galleries** — a film's, a series' or a game's page shows its videos and
  pictures, gathered from TMDB, fanart.tv, TheTVDB, Radarr, Plex, IGDB and RomM, in the member's language
  first. They open in a full-screen viewer. A YouTube video loads only when clicked, in its
  privacy-enhanced player.
- **Games** — a game's page shows its official PEGI mark and is laid out like a film's.
- **« Recently requested »** — a new row on the media home: what members asked for last through the
  portal's request tools, with nobody named.
- **Statistics you can trust**:
  - Community trends are checked against their sources. Achievements are counted once per member, XP
    granted by hand is a figure of its own, and no comparison is made with a period the statistic did not
    cover yet.
  - Personal figures (tickets, games played) count the member an event is about.
  - Duplicates of My media are gone.
  - The page uses My media's tiles, badges and sections.
- **The previous period in grey** — every statistics chart draws the previous period behind the current
  one, day by day.
- **My media's activity chart by person** — for the household and the server, a switch splits the bars
  by kind or by person. On the server, a member who does not manage media sees only « You » and « Other
  members ».
- **Charts readable under every palette** — a chart's series are now picked to stay apart from the
  palette's accent. Films and series were the same colour under many palettes.

### Closed issues

#### Security

- `security` The player could play any media server item through a title the member may watch; an item
  played through a title must now be the title itself, one of its episodes or one of its extras

#### Fixed

- `bug` A household profile's shelves came out nearly empty past the titles its age rating hides, and
  « Leaving soon » ignored the profile; both follow it, with each card's age badge
- `bug` A film not out yet showed « Released » while Radarr was already searching it; it stays « waiting
  for its release »
- `bug` A game's page was not laid out like a film's, with its videos and pictures above its summary
- `bug` On a phone, a retro save's picture showed half the game over a black band
- `bug` A dashboard widget's loading, unavailable or failed state sat in its top-left corner instead of its
  middle
- `bug` Too-small touch targets, text under the contrast limit on some interfaces, and a navigation drawer
  button that did not say whether it was open
- `bug` Community statistics disagreed with their sources: achievements counted twice, hand-granted XP
  mixed with XP earned, comparisons with a period the statistic did not cover
- `bug` Personal statistics (tickets, games played) were empty, and some repeated My media
- `bug` Two chart series shared a colour under many palettes (films and series, for one)
- `bug` Searching and the search health check filled the audit log with refused permissions (about
  70,000 a day)

#### New

- `feat` Every age rating a title has (cinema, TV, platforms, discs, France's CNC decision and warning),
  shown on its page, with the portal's country first
- `feat` Household profiles:
  - ratings read as the strictest of every country or as their average;
  - other countries added per profile;
  - warnings to avoid;
  - banned TMDB keywords.
- `feat` Trailers, featurettes and picture galleries on a title's page (films, series, games)
- `feat` A game's PEGI rating shown with its official mark
- `feat` A « Recently requested » row on the media home
- `feat` The previous period drawn in grey on every statistics chart
- `feat` My media's activity chart split by kind or by person, for the household and the server

#### Documentation and tooling

- `doc` A nightly regression suite checks, for each item the shop sells: its effect, readability, fit on
  screen and smoothness, on a phone, a tablet and a computer

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Titles are looked up again on TMDB for their full ratings, a batch at a time, in the background. Ages may
  shift slightly while this runs.
- With France as the portal's country, the CNC's visa list is imported once a week. The first import runs
  shortly after the upgrade.
- The built-in statistics are rebuilt at the first start. Statistics no longer shipped (the reading pack,
  « What I finished ») are retired.

---

# v1.6.0

## Portalab v1.6.0 — the member guide built into the wiki, and guided tours for the newest features

**Portalab now ships its own member guide**: about twenty pages, in English and French, installed in your
wiki and kept up to date by every release — each member reads it in their language. **New guided tours**
walk members through their household, the retro games, their settings and age ratings, and every tour is now
checked end to end before a release goes out.

![Portalab's member guide in the wiki, read in the member's language](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.6.0/assets/screenshots/wiki.jpg)

### Highlights

- **The member guide, built in** — first steps, the home page, watching and reading, requests, the shop,
  progression, Mediacards, the community, statistics, the assistant, notifications, support, the household,
  retro games and an FAQ, with screenshots. While the wiki is on, Portalab installs it and updates it with
  each release; a page you edit or delete stays as you left it, and a switch removes the guide.
- **Wiki pages in each member's language** — a translated page and the wiki's navigation follow the
  member's interface language.
- **New guided tours** — *My household* for the account's holder (the family dashboard, the household's
  economy, screen time as an agenda, access requests), *Retro games*, *My settings*, and age ratings in
  *Watch and read*. A tour is offered only to members who may use its feature.
- **Dates in your language** — the calendar, its widget and the statistics' month labels follow the
  interface's language, not the browser's.
- **Plex steady again** — Plex was marked unavailable for a minute every ten minutes, cutting live
  sessions, the watch history and the library sync meanwhile; posters now come through Plex's own photo
  transcoder, and a poster kept elsewhere is no longer taken for an outage.
- **The retro player in Portalab's look** — the emulator's menus, windows, buttons and fields take the
  theme's colours, font and corners.

### Closed issues

#### Fixed

- `bug` The calendar and a few dates were written in the browser's language (« Novembre 2026 » for a member
  who chose English); they follow the interface's language
- `bug` The catalog was wider than a phone's screen and slid sideways
- `bug` Over the assistant's window, a guided tour's bubble was hidden from screen readers
- `bug` A translated wiki page and the wiki's navigation always showed the source language
- `bug` A household profile was offered the tours of features it cannot use
- `bug` Plex was marked unavailable a minute every ten minutes (posters kept on another host were taken
  for an outage); its posters come through its photo transcoder and Plex stays available
- `bug` On a phone, the video player's settings panel ran past the screen's left edge

#### New

- `feat` Portalab's member guide in the wiki, in English and French, kept up to date by every release
- `feat` Guided tours of My household, Retro games and My settings; age ratings in « Watch and read »
- `feat` The retro player's emulator in Portalab's look

#### Documentation and tooling

- `doc` Every guided tour is walked end to end, on a phone and a computer, before each release
- `doc` The README's and the guide's screenshots taken again in each language

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- With the wiki module on, the member guide installs itself at the first start; switch it off with
  *Configuration › Portalab's member guide in the wiki*. Pages of the guide imported by hand before are
  taken over; your own pages are never touched.
- Images of versions before 1.6.0 are no longer on Docker Hub: use `1.6.0` or `latest`.

---

# v1.5.0

## Portalab v1.5.0 — households and profiles, retro games in the portal, age ratings that follow your country

**One account, a whole household**: each person gets a profile of their own — their home, their progress,
their rules — and the account's holder decides how the household earns and what each child may watch, and
when. **The library's retro games now play right in the portal**, with each member's saves. And **age
ratings follow the country your portal lives in**, with the strictest one when that country has none.

![The family dashboard: what each member watched, read and played lately](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.5.0/assets/screenshots/household.jpg)

### Highlights

- **Households and profiles** — a member makes a household (in the welcome, or later from their account
  page) and creates a profile for each person sharing the account: a child profile comes with age limits
  and screen time, every profile can have its own PIN. *My household* gathers the family's dashboard, the
  profiles, a weekly schedule with the time left right now, and the access requests a profile sends when a
  title is kept from it.
- **The household's rules** — any genre kept out, titles above an age hidden or locked, a week of
  screen-time spans like a calendar, minutes more today or no limits for a while in a few taps. The master
  chooses whether screen time counts the media only or every minute on Portalab, and a guard covers the
  screen once the time is over.
- **The household's economy** — a common pot (each profile keeps its own figures, privately, and everything
  it earns — XP, Coins, Contribution, boosters and rewards — is duplicated on the master's account, which
  stands for the household in the community) or separate profiles (each its own wallet, in the community
  publicly or anonymously). Switching rebuilds the pot or gives it back. Profiles never take part in
  community projects.
- **Retro games in the portal** — the RomM library's games start in the browser, with RomM's cores,
  gamepads, Flash in Ruffle and each game's age rating; saves and save states belong to each member and
  profile, copied to RomM; a member can authorise Portalab on their own RomM account.
- **Age ratings that follow your country** — *Administration › Site identity* now sets the portal's system
  language and country: the language metadata is fetched in, the country whose ratings count (a film rated
  « Tous publics » in France is no longer shown as 8+), the default dates and numbers. Without a rating for
  that country, the strictest of the others counts. Ratings show on every kind of media, and the catalog
  filters by « what this member may watch ».
- **A welcome for everyone** — members and profiles are welcomed: languages by their flags, the text size,
  a profile's own PIN, the household part for the account's holder (replayable later), and a last screen
  that explains how the portal works. Profiles are never asked about e-mails: their master's account holds
  them.
- **The pages between pages** — « not allowed », a page that is not there, an error, a service away, the
  portal loading or unreachable: one look, the sign-in's, always with a way back home.
- **Ten colour palettes offered** — Tangerine, Wisteria, Ruby, Amber, Seafoam, Sky, Petal, Coral, Stone and
  Opal join Ocean and Forest for every member, readable in light and dark.

### Closed issues

#### Fixed

- `bug` E-mail pictures were listed as « noname » attachments in Gmail; they no longer are
- `bug` Live TV never kept a play streak, and a sitting counted only its pieces' minutes; a long enough
  sitting keeps the streak and counts its whole length
- `bug` Wide screens left their right side empty and the bingo was far too big; pages use the width, the
  bingo fits
- `bug` *My household* had no tabs like the other pages; it has them, and a family dashboard
- `bug` « Switch profile » was misplaced on the desktop profile card
- `bug` The IGDB service card showed no sync; it says IGDB is read on demand
- `bug` The household's access-request e-mail did not use the detailed layout
- `bug` A profile's game showed in its master's « Continue »; whatever a profile watches, reads or plays in
  the portal stays its own (a play on the TV's own Plex app still counts for the account)
- `bug` Household profiles got no welcome (they inherited their master's « seen »); they get their own,
  with their PIN
- `bug` The language chosen in the welcome did not apply until a restart; it applies at once, and a
  member's dates follow their language
- `bug` On a phone, some pages slid sideways and the welcome's fields ran past the edges; nothing is wider
  than the screen any more
- `bug` A deleted profile still showed in the administration's charts and its requests waited, unnamed; an
  erased account leaves no trace on the administration's screens
- `bug` The system language could only be set in the arrival wizard; it has its own card in
  *Site identity*
- `bug` A household profile refused by its master's rules was counted as an intrusion attempt
- `bug` Relative times were written in the region's language (« il y a 2 heures » on an English page); they
  follow the interface's
- `bug` A few breadcrumbs stayed in English on a French page (« My household », « A book »…)
- `bug` With separate profiles, the family dashboard still showed a common « household wallet »; it shows in a
  common pot only
- `bug` The welcome's new French screens said « vous » where the rest says « tu »

#### New

- `feat` Household profiles: several profiles per account, PINs, child restrictions, a household economy
- `feat` Retro play: RomM's games in the portal, saves and states per member and profile, controls and more
  engines, each member's own RomM account
- `feat` The household's policy: any genre kept out, a weekly screen-time plan, temporary access in a few
  taps; screen time as a calendar with the live countdown
- `feat` The master chooses what screen time counts: the media only, or every minute on Portalab
- `feat` The household's economy, the master's choice: a common pot or separate profiles; each profile's
  own play streak (and the pot's)
- `feat` Make a household in the welcome (the account's holder only), replayable later
- `feat` Age ratings shown prominently for every kind of media; the catalog filters by age rating
- `feat` Age ratings follow the portal's system language and country, set by the administrator
- `feat` The media home shows a row of what arrived last for each kind (books, audiobooks, games…)
- `feat` Gamification tells the library's video games (RomM) from the portal's mini-games
- `feat` The administrator chooses the plays that keep a streak and their minimum length
- `feat` The administration's charts can show household profiles on their master's row; the members'
  streaks list the profiles
- `feat` One look for the pages between pages (not allowed, not here, error, loading, sign-in)
- `feat` The setup assistant covers the system language and the households
- `feat` Ten more colour palettes offered to everyone
- `feat` The daily quest « Mailbox » (read a notification) is gone

#### Documentation and tooling

- `doc` Households, retro games, the system language and the palettes in the README, the guides and the
  wiki, with new screenshots

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts).
- Set **Administration › Site identity › System language and country**: until you do, the portal follows
  the interface language you chose, and age ratings follow that language's country.
- Households start as a **common pot**; each master can switch to separate profiles in *My household*. A
  member who never created a profile no longer sees *My household* until they make a household (from their
  account page). Households can be switched off in *Administration › Modules*.

---

# v1.4.1

## Portalab v1.4.1 — pictures in e-mails, new versions announced, a security check-up

**Pictures show in the e-mails again**: newsletters and articles now carry their pictures inside the e-mail.
**The Version page tells you when a newer Portalab is released**, and gives a security check-up of your
portal with what to do for each point.

### Highlights

- **Pictures in the e-mails** — an edition's posters and covers and an article's images travel in the
  e-mail itself, so they show even when the mail client cannot reach the portal: a portal on your LAN, or
  behind a proxy that asks to sign in first (Authentik's forward auth, for instance). Each recipient gets only
  the pictures they may see; pictures from other sites stay links.
- **New versions announced** — *Administration › Version* shows whether a newer Portalab is out on GitHub,
  with a link to its release notes and a **Check now** button. Only GitHub's public releases page is read,
  twice a day at most, and nothing about your portal is sent. Turn it off with *Check for new versions* in
  *Administration › Configuration*.
- **A security check-up** — the same page lists how the portal is protected: HTTPS or plain HTTP, your
  two-step verification and how many members use it, the password length, the single sign-on's e-mail
  trust, the outbound allow-list, the `/metrics` token, TLS for e-mails and the last backup. Each point
  that can be improved says why and links to its setting.
- **The build** — the commit and date the image was built from.

### Closed issues

#### Security

- `security` The release image is signed again: the signing step could not read its key and skipped the
  signature (v1.4.0 was signed afterwards, by its digest)

#### Fixed

- `bug` Pictures did not show in the newsletters and in the articles sent by e-mail (the mail client was sent
  to the portal, which it often cannot reach); they now travel in the e-mail
- `bug` Live TV earned a gain line every two or three minutes; a sitting now counts once, with all its
  minutes
- `bug` The booster earned for finishing a season showed as « Plays (other kinds) »; it now shows with the
  episodes
- `bug` The Version page could show an older version than the one running

#### New

- `feat` The Version page announces a newer release, shows the image's build and a security check-up of the
  portal, each point linked to its setting

### Upgrading

- `docker compose pull && docker compose up -d`. No migration in this release. The update check is on by
  default; with the outbound allow-list on, `api.github.com` is already allowed for it.

---

# v1.4.0

## Portalab v1.4.0 — two-step verification, and a portal hardened and checked at every release

**Members can protect their account with a code from an authenticator app**, and are told when something
changes on their account. Signing in now works on a portal reached in plain HTTP from the LAN (the setup
wizard no longer stops at « Authentication required »). Behind the scenes, every release is now scanned,
fuzzed and signed before it is published.

### Highlights

- **Two-step verification** — in *My account*, a member turns it on with their password, scans a QR code
  with any authenticator app (Aegis, Google Authenticator, 2FAS, Bitwarden…) and gets ten single-use recovery
  codes. Signing in then asks for the password, then a code. An administrator can turn it off for a member
  who lost their phone and their codes. Accounts of the single sign-on keep their provider's own.
- **Told about your account's security** — a notice (and an e-mail when enabled) when the password is
  changed or set by an administrator, a single sign-on account is linked, the account is blocked by the
  intrusion guard, or two-step verification is turned on or off.
- **E-mails that say what they are about** — each notification e-mail now shows its details (who, what,
  when, the amounts…) instead of the same title and button for everything.
- **Checked before it ships** — each image is scanned (Trivy, OWASP ZAP), the API fuzzed from its contract,
  and the image published is the one that was checked. It comes with its SBOM and is signed: verify it with
  `cosign verify --key cosign.pub sharkhunterr/portalab:1.4.0` (see *Checking the image you run*).

### Closed issues

#### Security

- `security` Two-step verification (TOTP) for local accounts, with recovery codes
- `security` Members are told about their account's security events: password changed or set, single
  sign-on linked, account blocked, two-step verification turned on or off
- `security` Common and leaked passwords are refused (offline list of the 100,000 most used), as is a
  password holding the login or the name
- `security` Sign-ins are audited; CSRF and single sign-on failures are logged; API answers are never cached
  and the browser's cache is cleared at sign-out; backup archives cannot ask for excessive key-derivation work
- `security` A single sign-on links an existing account by e-mail only when the provider vouches for that
  e-mail (a setting allows providers that never say), and the provider's issuer is checked
- `security` A plugin's database queries run on its own connections, signed in as its own role: it can no
  longer step out of its schema
- `security` Fixes found by fuzzing the API: a crafted log line could slow the server (ReDoS), a news
  source could be pointed at an internal address after its check (DNS rebinding), malformed input could
  answer « internal error » instead of a clear refusal
- `security` The database container runs read-only, without privileges it does not need
- `security` Every release is scanned (Bandit, Semgrep, Trivy image and configuration, OWASP ZAP, API
  fuzzing), published with its SBOM, signed with cosign, and rescanned every week
- `security` An OWASP ASVS 5.0 level 2 review of the portal, published in the documentation

#### Fixed

- `bug` Signing in did nothing on a portal reached in plain HTTP from the LAN, and the setup wizard stopped
  at « Authentication required »; it now works, keeping the secure cookies over HTTPS
- `bug` The « services degraded » banner appeared without having been asked for; it is now an automation
  template, off unless an administrator turns it on
- `bug` The XP and coins of a review showed as « Plays (other kinds) »; they now show as « Reviews »

#### New

- `feat` Notification e-mails show what each one is about, with its details

#### Improved

- `improvement` Pages load faster: no more database queries repeated in a loop (the slowest page went from
  over a second to about a tenth), and a first visit downloads half as much
- `improvement` Dead code removed and stricter code checks, now blocking in the release pipeline

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts). This release
  adds the tables of two-step verification.
- The reference `docker-compose.yml` now runs the database container read-only with fewer privileges: take
  the new file to benefit from it (your `.env` and `appdata/` stay as they are).

---

# v1.3.0

## Portalab v1.3.0 — choose what a backup brings into a new portal

**Importing a backup is no longer all or nothing.** A new portal's arrival wizard now shows the archive's
parts to tick: keep the services, automations, marketplace, e-mail settings and gamification, and leave the
members out, for instance. What a part needs comes with it, and the Admin's account always comes.

### Highlights

- **What to bring, part by part** — after checking the archive, the wizard lists its parts as cards: site and
  settings, members, services, e-mail and notifications, media, statistics, automations and workflows,
  content, gamification, marketplace, look, plugins, AI assistant, service status, and the technical history
  when it was saved. Each says what it holds. Everything is ticked; untick what this portal should not take.
- **Linked parts follow** — ticking the marketplace ticks the gamification (its currency), and the card says
  why; media and automations bring the services. Each module's settings follow its part: the e-mail server
  comes with *E-mail and notifications*. Nothing is left pointing at something that did not come.
- **Without the members** — the Admin's account is the only one brought. What the members made (automations,
  pages, articles, products, decisions) is handed to the Admin; what was theirs (balances, XP, achievements,
  purchases, play history) stays out, and the gamification starts with everyone at zero.

### Closed issues

#### New

- `feat` Choose what a backup brings into a new portal: parts to tick, what each needs brought with it, the
  Admin's account always, the other members only when chosen

### Upgrading

- `docker compose pull && docker compose up -d` (the migrations run before Portalab restarts). No migration
  in this release. Every part ticked imports the whole portal, as before; older archives work as they are.

---

# v1.2.0

## Portalab v1.2.0 — play streaks you can see, audiobooks that count

**Play streaks get a page of their own.** Members see how far their streak has gone, the road to the next
multiplier and their last two weeks at a glance. Administrators follow every member's streak from the
gamification overview. Audiobooks listened to in Grimmory now count as one sitting, and finishing one earns
its reward. Book requests show their cover in the automatic newsletters. And installing Portalab now takes
one `docker compose up -d`, on Unraid too.

### Highlights

- **A streak card on the progression page** — a flame that burns hotter with each tier, and whether today
  already counts or is still to play before midnight. Below it, a progress bar cut at each tier (×1.5, ×2…)
  lights up as the days go by. A strip of the last 14 days shows each day as counted, covered by a freeze,
  missed, or still to play today. The card also shows the member's record and the freezes they hold.
- **Every member's streak for the administrators** — the gamification overview lists each member's
  streak, the longest first. Each row shows the multiplier and progress towards the tiers, whether today
  counts, the last 14 days, the record and the freezes held. A member's name filters the overview to them.
- **Installed with one command, on Unraid too** — the Compose file creates its folder and its secrets on
  the first start, migrates the database and starts Portalab. Everything lives in one folder (`appdata/`).
  On Unraid, paste it as a Docker Compose Manager stack: Portalab shows in the Docker tab with its icon and
  WebUI.

### Closed issues

#### Fixed

- `bug` An audiobook listened to in Grimmory showed up as many short « interrupted session » lines; a
  sitting is now one line, like a film
- `bug` Finishing an audiobook (in Grimmory or in Portalab's player) was not detected; it now earns the
  rewards the administrator set for a finished audiobook, from the administrator's « finished » threshold
- `bug` Automatic newsletters showed requested books without a cover or details; they now show the book's
  cover and its description, year, genres and rating from Hardcover, linked to its sheet
- `bug` Automatic newsletters could not show the poster of a requested film or series not yet in the
  library; it now shows
- `bug` On a first install, the migrations could start while the database was still being created, and
  fail; they now wait for it

#### New

- `feat` A play streak card on the progression page: the road to the tiers, the last 14 days, the record
  and the freezes held
- `feat` Every member's play streak in the gamification overview
- `feat` A Compose file that needs no preparation: one `docker compose up -d` creates the folders and the
  secrets, migrates and starts Portalab, and stops with a clear message instead of replacing a lost secret

#### Documentation and tooling

- `doc` A frontend test no longer fails on a slow CI runner
- `doc` Installing on Unraid with Docker Compose Manager, and an `.env` example listing every Compose variable

### Upgrading

- `docker compose pull && docker compose up -d` with the new Compose file: the migrations now run on their
  own (media). The upgrade merges past Grimmory audiobook pieces into one play per sitting. The XP those
  pieces earned stays earned. A book whose last sitting reached its end gets its finish reward at the next
  reading of Grimmory's history.
- **The Compose file changed.** Portalab's files, the database and the secrets now live in one folder
  (`appdata/`) instead of Docker volumes and a `secrets/` folder. Move them once before switching to the new
  file, as described in
  [Coming from the Compose file of Portalab 1.1 or earlier](https://github.com/sharkhunterr/portalab/blob/v1.2.0/docs/getting-started.md#coming-from-the-compose-file-of-portalab-11-or-earlier).
  Until then, your current Compose file keeps working with 1.2.0.

---

# v1.1.0

## Portalab v1.1.0 — every book, saga and game to ask for, newsletters that write themselves

**The biggest update since launch.** Members can now find and ask for any book, audiobook or game — not only
films and series — with a full sheet even when the library doesn't have it yet. Every saga, book series and
game franchise gets its own page. Members review what they watched and report a problem in two clicks.
Newsletters write themselves and land in inboxes in Portalab's own look, each member gets a news feed of
their own, quests move to the Games page with a monthly media bingo, and booster openings get a whole new
range of scenes, in video and over the whole screen.

![A book the library doesn't have yet: its sheet, its series, and « Ask for it »](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/book-sheet.jpg)

### Highlights

- **Ask for any title, not just films and series** — books, audiobooks, comics and games are asked for the
  way films are: the same « Request a title », the same « My requests » with each cover, the same queue
  and figures for the administrators. A request opens in a window over the page you are on, and Portalab
  says at once when the library already has the title or another member asked for it. When a book or a game
  arrives, the request turns « Available » by itself. Administrators choose which kinds members may ask for
  in the new *Title requests* module.

![Books and films side by side in « My requests »](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/requests-books.jpg)

- **A sheet for every book and game, in the library or not** — with Hardcover, an author's page lists their
  whole bibliography and a book series every volume, owned or missing, in the member's language and in the
  editions the administrator prefers. A missing book opens on a sheet laid out like a library title:
  description, series, editions, authors — and « Ask for it ». A book held only as an audiobook stays
  available to ask for as a book. Search suggests the books and games to ask for next to the library's.
  The new IGDB connector brings a game franchise's games and a missing game's sheet.
- **Sagas, series and franchises** — a film's saga, a book series and a game franchise are told the same way
  on every title's page: the title's place in it (« Volume 2 ») and its other titles on a rail. Each one has
  its own page with every title in order, including the films of a saga still to ask for.

![A saga's page: every film in order, those in the library and those to ask for](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/collection.jpg)

- **Reviews and « Report a problem »** — a title's page has one bar of small actions: I like it, not for me,
  later, my review, follow, report. Members rate what they watched, read, listened to or played from 1 to 5
  with a few words if they want, and the average shows on the title. « Report a problem » opens a ticket of
  the type the administrator chose, tied to the title: its poster shows in the ticket lists, and the team
  sees each media server's files and streams. A title with open reports is flagged on its poster everywhere.

![A title's page: the actions bar — taste, later, review and report](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/title-actions.jpg)

- **The month's media bingo** — one card for every member, drawn from what the library can fill (a genre, an
  era, a country, a series…). A full card gives a booster of its genre. Retro games played through RomM now
  earn their minutes like films and series, and live TV can have a reward rule of its own.
- **A smoother shop** — the marketplace now shows its products a page at a time, and a switch holds the
  animated previews still while browsing (they still play in a product's window).

- **Automatic newsletters** — editions that write themselves from what arrived, what was watched and what
  is coming, built on visual templates. Each one has its own name, e-mail subject, contents and charts, and
  each can be switched on or off. Preview the real e-mail without sending it, then publish it as a news
  item, send it by e-mail, or both. Members are subscribed by default and can unsubscribe from each one.

![Automatic newsletters, each on its own cadence and template](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/automatic-newsletters.jpg)

- **E-mails in Portalab's look** — every e-mail keeps its art direction, Gmail included. It is sent under a
  sender name rather than a bare address. Through the API, the administrator can turn off e-mails to
  members while keeping their own.
- **Headlines and My feed** — the administrator's front page plus each member's own feed of followed
  channels. Administrators set up the RSS sources. Each channel gets its own colour, unread items are
  badged, older items come in pages and YouTube videos play in place. My feed also comes as a dashboard widget.

![My feed: the server and every followed source, each in its colour](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/my-feed.jpg)

- **Quests and achievements** — new goals on using the portal, plays, requests, games and support. They
  have conditions per step, translated texts and a clear done state, with the time left until the next
  reset. Quests now appear on the Games page, with filters, a progress bar and a reminder in Today's games.

![Quests on the Games page, with filters and a progress bar](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/games-quests.jpg)

- **Boosters and cards** — a full booster range: eighteen genres, three rarities, fourteen editions and four
  themes, each with its own opening scene, in video or over the whole screen. New scenes include Impact,
  Sumi, Géode, a manga universe and Apothéose. Genre frames sit next to the edition frames, and the frame
  seen at the opening is the one the card keeps. Identical boosters are stacked with a count.

![Genre boosters waiting in the reserve, stacked with a count](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.1.0/assets/screenshots/booster-range.jpg)

- **A welcome that sets the portal up** — new members link their media accounts, then pick how far they play
  on a four-notch gauge: just the media, passive, collector or keen. They tick what they want on their home
  and how they want to be told. Their dashboard is made with it, from the one the administrator prepared for
  their play profile. Two new widgets, My reserve and My Mediacards, come with it.
- **A clearer member menu** — arranged by intent: News, Media, Games, Community, Shop, Help, Statistics and
  Me.
- **Community projects and the reserve** — a project page shows who backed it, what is still needed and a
  timeline. Unread badges mark what arrived in the reserve, and every pack still to open is listed.
- **For administrators** — set a member's password from their card (your own password asked first, the
  member signed out everywhere), and suggest feed sources members follow in one click.
- **The reader** — a PDF or comic page always fits the screen, with whole page or full width for comics.
- **Quick access widget** — pick the services it shows and their order. Each one is coloured by its state,
  and the widget adapts to its size.

### Closed issues

#### Fixed

- `bug` Plays were no longer rewarded after Plex restarted: Plex reused session keys, and plays from its history
  were taken for live ones. The missed plays have been rewarded since
- `bug` A finished season was dated by the episode that triggered it; it is now dated by its last episode
- `bug` A card booster bought from the shop opened in the default scene instead of its product's
- `bug` Refreshing a page full of images showed « Error » instead of the portal
- `bug` Backing a community project showed as « Other » in the journals
- `bug` The calendar shows today's content without a click
- `bug` The goal bar of a project uses the theme's colours
- `bug` Goals: texts are translated, the done state is readable, and the time left and next reset are shown
- `bug` The e-mail (SMTP) settings are gathered in one clear form
- `bug` The SMTP form no longer appears twice, and the misleading « Delivered » count is gone
- `bug` E-mails keep Portalab's art direction in Gmail
- `bug` Newsletters page: the live preview is on demand, and the misleading « Newsletter » digest block is
  gone
- `bug` A newsletter's subtitle follows its content
- `bug` My feed: a newly added source no longer floods the unread badge with its past items
- `bug` Mediacards: every pack still to open is listed, not only the last 20
- `bug` Reader: a PDF page no longer overflows the screen, and comics get whole page or full width
- `bug` A book's page no longer shows its progress twice
- `bug` An author's page: « Absent » no longer sits against the « Ask for it » button
- `bug` The header search shows its spinner while it searches
- `bug` An author's books are shown in the member's language, and a book the library holds in parts is no longer
  shown as missing
- `bug` A library audiobook is shown as an audiobook, not a book, on an author's or a series' page
- `bug` A book held only as an audiobook can still be asked for as a book
- `bug` A book held as an audiobook can be asked for as a book from an author's or a series' page
- `bug` Book and game requests show their cover and link to their sheet in « My requests »
- `bug` News: smaller cards on a phone, two to a row
- `bug` An audiobook skipped a chapter ahead and counted it as listened time; only what is heard counts now
- `bug` The accessibility checks (keyboard journey, component gallery) pass again

#### New

- `feat` Automatic newsletters: editions that write themselves, built on templates
- `feat` See an edition's real e-mail without sending it to members
- `feat` Turn off e-mails to members while administrators keep theirs, through the API for now
- `feat` E-mails in Portalab's art direction, and a Portalab newsletter template
- `feat` An edition's contents can each be switched on and off
- `feat` An edition's statistics as charts, each to switch on
- `feat` Each automatic newsletter has a name and an e-mail subject
- `feat` Members are subscribed to each automatic newsletter by default and can unsubscribe one by one
- `feat` Automatic newsletters shown as cards with a switch, Test / Edit / Delete, and editing in a window
- `feat` Each automatic newsletter has its own template, chosen visually, and each template says who uses it
- `feat` Publish an automatic newsletter as a news item, send it by e-mail, or both
- `feat` Testing an automatic newsletter also publishes it as news when that option is on
- `feat` A published newsletter is an ordinary news item, no longer duplicated in the Newsletters tab
- `feat` E-mails go out under a sender name instead of the bare address
- `feat` My feed: a dashboard widget, and YouTube videos played in place
- `feat` My feed: news pages, and an icon for each source type (YouTube, podcast…)
- `feat` Unread badges on My feed's news and on what arrives in the reserve
- `feat` An unread news badge on « Headlines »
- `feat` A colour for each news channel
- `feat` Quick access widget: choose and order the services, coloured by state, adapting to its size
- `feat` Mediacards boosters: a scene for each genre and rarity, with five new genre scenes in video
- `feat` Booster scenes for the 14 Mediacards editions
- `feat` Identical boosters are stacked in the reserve and on the cards page, with a count badge
- `feat` Projects and reserve: badges, the form in a window, a new look for « My reserve »
- `feat` A project's page shows who backed it, what is still needed and a horizontal timeline
- `feat` New goals on using the portal, plays, requests, games and support
- `feat` Goals editor: conditions per step, progress actions, a Discovery type and more icons
- `feat` Quests on the Games page
- `feat` Filters on the quests page
- `feat` Quests show a done / total progress bar instead of « 29 to do »
- `feat` The welcome sets the portal up: media accounts, a four-notch play gauge, a home made to the member's
  tastes from the administrator's dashboard for their play profile, notifications and e-mails; new My
  reserve and My Mediacards widgets
- `feat` A quest reminder in Today's games
- `feat` Booster scenes can play video: MP4 or WebM with transparency, looping backdrops, and an effect played over
  the card
- `feat` A card's reveal can take the whole screen: the rarity first, then the card turning
- `feat` Impact: a booster opening in the style of an animated trading-card game, drawn as a comic
- `feat` Sumi: a booster scene in ink and gold, like Japanese lacquerware
- `feat` Géode: a booster scene inside a geode, made for video
- `feat` A manga universe of booster scenes: Shōnen, Magical girl, Ninja and Mecha
- `feat` Genre frames for media cards, next to the edition frames: eighteen frames, one for each main genre
- `feat` The full booster range: eighteen genre boosters, each with its own video scene, plus rarity and theme
  boosters (Japan, Anime, Kaijū and robots, Samurai and ninjas). The frame seen at the opening is the one the
  card keeps
- `feat` Set a member's password from the administration
- `feat` My feed: sources suggested by the administrator (RSS, YouTube…), added in one click
- `feat` Sagas, book series and game franchises told the same way, each with its own page
- `feat` Hardcover: an author's bibliography and the missing volumes of a series
- `feat` Asking for titles no service handles (books, games…): a module to switch on, with « me too »
- `feat` A missing book's sheet from Hardcover: description, series, editions, and asking for it
- `feat` Hardcover: the service's preferred edition languages
- `feat` A missing book's sheet looks like a library title's page
- `feat` Search: books, audiobooks and games to ask for among the results
- `feat` One way to ask: « Request a title » and « My requests » for every kind of media, one admin page
- `feat` Ask for a book or a game in a window, without leaving the page
- `feat` Book and game requests are requests like films': same lists, same queue, same statistics
- `feat` Marketplace: a switch to hold the animated previews still
- `feat` Marketplace: products a page at a time instead of « Show more »
- `feat` Retro games played through RomM count like films and series: the administrator's XP rules, quests and
  statistics, and a game's estimated length on its page
- `feat` « Report a problem » on a title's page: a ticket tied to the media, its technical sheet for the team,
  and the open reports flagged on its poster
- `feat` Members' reviews: a rating from 1 to 5 and an optional comment on what they watched, read or played
- `feat` The month's media bingo on the Games page, the same card for everyone, a full card earning a booster
- `feat` Plays are caught up from the moment an account was linked, not only from the last 48 hours
- `feat` A film or episode stopped in the last two minutes before its end credits counts as finished, and
  earlier plays have been reviewed

#### Documentation and tooling

- `doc` The guided tours, the member guide (the wiki) and the documentation follow the new menu and every new
  feature, with four new tours: the news, games and quests, my reserve, community projects
- `doc` The release pipeline's lint and built-in pack checks pass again

#### Improved

- `improvement` News: Headlines (administrators) and My feed (members), with follows, configurable RSS sources and
  unread items
- `improvement` The member menu is arranged by intent: News, Media, Games, Community, Shop, Help, Statistics and Me

### Upgrading

- Migrations run with `docker compose run --rm migrate` (cards, games, marketplace, media, news, support
  and the new `requests` schema). The upgrade
  queues one review of the past 30 days of plays. That review grants the finish bonuses missed under the
  old end-credits rule, without counting any watch minute twice.
- A visual pack may now weigh up to 40 MB.
- Optional: to let members ask for books and games, add a Hardcover service (and IGDB for games) under
  *Services*, then switch on the kinds of titles under *Title requests*.
- Optional: set a sender name under *Communication → E-mail*. Without one, e-mails go out under the site's
  name.

---

# v1.0.0

## Portalab v1.0.0 — the front door of your homelab

**Portalab is the portal your friends and family open instead of a dozen apps.** One catalog for every media
service, requests that explain themselves, a player, a reader and a radio in the browser, statistics of
everything they watched, read and heard, news, a wiki and support — and, for those who want it, a whole
game on top: levels, quests, mini-games, collectible cards cut from your own library and a shop to spend
what they earn. One Docker image, one PostgreSQL database, your server. Every feature is set by the
administrator.

![Portalab's home: each member's own dashboard](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/home.jpg)

### A home page that shows everything at a glance

Portalab opens on **a dashboard each member builds**: what to continue, what arrived since the last visit,
a title for tonight, whether every service is up, the wheel of the day, the calendar, the radio, requests,
quests, statistics… Add, arrange and resize widgets, with a layout of its own on the phone — or keep the
one the administrator prepared.

### Everything on the media server, in one place

- **One catalog** for Plex, Jellyfin, Sonarr, Radarr, Grimmory and RomM: films, series, music, books,
  comics, audiobooks and retro games — one page per title, available, coming, requested or leaving soon.
- **Ask from Portalab** — search any film or series and request it in one click, within your quota
  (Overseerr / Jellyseerr).
- **"Why is my film still not on Plex?" — answered.** Every request is followed from the ask to the
  screen: approved, released, searched, downloading (with the torrent's real state), imported, available —
  each step in plain words, and the assistant can explain it.
- **Watch, read and listen in the browser** — video with subtitles and Chromecast, EPUB/PDF/comics reader,
  audiobook player that remembers where you stopped.

![A title's page](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/title.jpg)
- **The radio** — SUB/WAVE live, what plays, ask the DJ for a song; the player follows you across pages.

![Where a request stands](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/request-journey.jpg)

### Statistics of everything you watch, read and hear

Time spent, plays, favourite titles, hours and weekdays, genres, cast, decades, devices and quality — films,
series, live TV, music, books, audiobooks, radio and games, each tab shown only when a service of yours
feeds it. Yours or the whole server's, over any period, plus a yearly recap.

![Statistics](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/statistics.jpg)

### A game — for those who want to play

Optional for every member: play it all, play without the cards, or don't play.

- **XP, levels, coins and contribution** from watching, reading and listening, from requests, and from
  taking part (news, wiki, tickets, feedback, events); quests, achievements, streaks, leaderboards and
  seasonal campaigns.
- **Mini-games** from your own library — the daily wheel, the title of the day, the blurred scene, the cast,
  the hidden synopsis, higher or lower, the timeline — alone or in a party.
- **Mediacards** — collect your favourite films and series as trading cards cut from your library, opened
  from boosters in a scene of their own.
- **The marketplace** — spend what you earn (never real money) on interfaces, palettes, frames, name
  styles, badges, effects, and on features: statistics tabs, extra requests, radio requests, widgets,
  access to content. Community projects funded together.

![Mediacards](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/cards.jpg)

![The marketplace](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/marketplace.jpg)

### Community, content and help

- **News** with an editorial workflow and **newsletters by e-mail**; an **internal wiki**, versioned; a
  **calendar**; events and proposals voted by the community; profiles and an activity feed.
- **Terms of use** published in versions and accepted by every member.
- **Support tickets**, **feedback** (bug reports, suggestions, surveys and review forms with the team's
  answers), **service status** for every connected service and **incidents** that say what broke and when
  it was fixed.

### Yours to shape

- **Full personalisation** — interface, palette, light or dark, profile, language, notification
  preferences per topic, in the portal and by e-mail; **guided tours** of every part.
- **Global search** across media, people, wiki, news, tickets and products — exact or by meaning.
- **An AI assistant** (Ollama or any OpenAI-compatible server, MCP tools) acting only with the member's own
  rights.
- **For administrators** — every module, reward, price, quota, theme, page and permission is set from the
  administration; themes and sandboxed visual packs, automations, plugins, backups, audit, alerts.

![The administration's control center](https://raw.githubusercontent.com/sharkhunterr/portalab/v1.0.0/assets/screenshots/admin.jpg)

### Connects to your stack

Plex · Jellyfin / Emby · Tautulli · Overseerr / Jellyseerr · Sonarr · Radarr · qBittorrent · Deluge ·
Maintainerr · Grimmory · RomM · SUB/WAVE · TMDB · TheTVDB · fanart.tv · SearXNG · Ollama and
OpenAI-compatible servers · Authentik and any OpenID Connect provider · Unraid · Glances.

### Ready for the internet

Audited and scanned (Semgrep, Bandit, Trivy, Gitleaks, Nuclei, OWASP ZAP) before this release:
reverse-proxy aware (`TRUSTED_PROXIES`), first setup from the local network only, throttled sign-in and an
intrusion guard, default-deny permissions on every route, single sign-on with accounts linked by the
server, strict Content-Security-Policy, sandboxed visual packs, encrypted secrets and backups.

### Getting started

```bash
docker pull sharkhunterr/portalab:v1.0.0
```

Follow the [quick start](https://github.com/sharkhunterr/portalab#quick-start): create the secrets,
`docker compose up -d postgres`, `docker compose run --rm migrate`, `docker compose up -d portalab worker`,
then open the portal from your local network to set it up. The
[documentation](https://github.com/sharkhunterr/portalab/tree/main/docs) covers members, administrators and
going on the internet.

---
