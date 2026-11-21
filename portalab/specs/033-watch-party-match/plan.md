# Implementation Plan: Watch Party Match

**Branch**: `033-watch-party-match` | **Date**: 2026-11-21 | **Spec**: [spec.md](spec.md) | **Issue**: #516
**Input**: Feature specification from `/specs/033-watch-party-match/spec.md`

## Summary

Watch parties belong to Media (`024`): a sub-package `modules/media/watchparty/` holds the pure rules
(`rules.py`: filters, deck size, match rule, screening time, draw, per-participant order, ranking), the library
reader (`library.py`: films or series present in a library with genres, countries, languages, rating, runtime,
seasons and the strictest age that `032`'s `TitleGate` computes; « seen by all » from `user_progress`) and the
service (`service.py`). The pool is drawn once at creation (stable hash on the party id) among the titles kept
by the filters and by **every** participant's `TitleGate.blocked` set; a member who joins later withdraws, for
everyone, the titles their restrictions forbid. Votes are rows; a title is matched (`matched_at`, never
cleared) when its likes reach `needed(rule_min, joined)`. A periodic job (`media.watchparty_tick`, every
minute) sends the two-hour reminders and closes due parties, freezing their result.

Other modules are reached only through capabilities: `notifications.send` (category `media.watchparty`,
templates `media:notify.watchparty.*`), the calendar source registry (source `media_watchparty`),
`identity.members` + the visibility filter (who can be invited), `household.profiles` (my household's
profiles), `identity.directory` (names). Events `media.watchparty.finished` / `.matched` / `.closed` go to
the outbox; the Games reward rules proposed by the front (`DEFAULT_GAME_RULES`) gain two rules reading them.
The Games hub is not changed server-side: its page shows a card and my open parties from the media API.

Front: `features/media/watchparty/` — the list and the three-step creation (`WatchPartiesPage`,
`CreateParty`: what / who / when, presets, live count), the party page (`PartyPage`: deck reusing the Taste
deck's gesture and classes, matches with a celebration, result, management, « Pass the phone » through
`032`'s profile switch), a card on the Media home above the taste rows, a card in the Games « Together »
section listing my open parties. Polling every 3 s while a party page is open (match within 5 s).

## Technical Context

**Language/Version**: Python 3.12 · TypeScript 5.9 (Node 22)
**Primary Dependencies**: existing only (FastAPI, Pydantic 2, SQLAlchemy 2 async, React 19, TanStack Query,
Radix). **No new dependency.**
**Storage**: PostgreSQL — migration `media_0032` (4 tables in schema `media`).
**Testing**: pytest (unit rules; integration on PostgreSQL with the media harness), Vitest + axe.
**Constraints**: library titles only; nothing written to Plex/Jellyfin; no vote visible before a match or the
close; restricted profiles' limits applied to the whole pool.

## Constitution Check

- II Modular: everything in Media; other modules via capabilities only (import-linter contracts kept).
- IV Events: three declared event types, ids only in payloads, dedup keys.
- VI Security: permission `media.watchparty.use` (default role `user`) on every route; a party is visible to
  its participants only (404 otherwise, no existence leak); creator-only actions checked server-side;
  invitees limited to members the creator can see and profiles of the right household; inputs bounded.
- VII Privacy: tables keyed by members erased and exported by `MediaParticipant`; user FKs cascade.
- XIV Deterministic rules: draw and order from a hash, ranking with full tie-breaks; unit-tested.
- X/XII UX and accessibility: phone first, every swipe has a button and a key, axe-tested pages; en/fr.
- XV Economy: rewards only through reward rules administrators control, bounded per day.

## Project Structure

```text
backend/src/portalab/modules/media/watchparty/{rules,library,service,calendar}.py
backend/src/portalab/modules/media/api/watchparty.py         # /api/v1/me/watch-parties/*
backend/src/portalab/modules/media/models/__init__.py        # WatchParty, Member, Title, Vote
backend/migrations/media/versions/20261121_1200_media_0032_watch_parties.py
backend/locales/{en,fr}/media.json, calendar.json            # watchparty.* , notify.watchparty.*
backend/tests/unit/media/test_watchparty_rules.py
backend/tests/integration/media/test_watch_parties.py
frontend/src/features/media/watchparty/                      # api, page, create, party, deck, css
frontend/src/features/media/home/MediaHome.tsx               # « What are we watching? » card
frontend/src/features/games/GamesPage.tsx, rewards.ts        # Together card, my parties, rules
frontend/tests/unit/media/watchparty.test.tsx, frontend/tests/a11y/watchparty.test.tsx
```

## Known limits

The « libraries » filter of FR-003 is left out (titles are not tied to a library in the catalog; availability
is per title). A creator's account deletion removes their parties (cascade) instead of notifying participants.
Live updates are polled (3 s) rather than pushed.
