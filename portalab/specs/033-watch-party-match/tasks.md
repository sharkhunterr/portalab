# Tasks: Watch Party Match

**Input**: spec.md, plan.md, data-model.md, contracts/watch-parties-api.md · **Tests**: requested (quickstart.md)

## Phase 1: Foundation

- [X] T001 Pure rules `backend/src/portalab/modules/media/watchparty/rules.py` and `backend/tests/unit/media/test_watchparty_rules.py`
- [X] T002 Library reader `backend/src/portalab/modules/media/watchparty/library.py` (candidates, facets, seen by all)
- [X] T003 Models in `backend/src/portalab/modules/media/models/__init__.py` and migration `backend/migrations/media/versions/20270111_0900_media_0027_watch_parties.py`
- [ ] T004 Permission `media.watchparty.use` in `backend/src/portalab/modules/media/permissions.py`; event types in `backend/src/portalab/modules/media/events.py`; category `media.watchparty` in `backend/src/portalab/modules/media/module.py`

## Phase 2: US1 + US2 — create, swipe, match (P1)

- [ ] T005 [US1] Integration tests `backend/tests/integration/media/test_watch_parties.py` (create, preview count, library only, restrictions union, too few, draw size, swipe, undo, hidden votes, unanimity, majority, visibility 404)
- [ ] T006 [US1] Service `backend/src/portalab/modules/media/watchparty/service.py` (create, preview, facets, invitable, view, deck, vote, undo)
- [ ] T007 [US1] Router `backend/src/portalab/modules/media/api/watchparty.py`, included in the media router; exposure labels in `backend/src/portalab/modules/media/exposure.py`
- [ ] T008 [US2] Notifications (invited, matched) and events (finished, matched) from the service; templates in `backend/locales/{en,fr}/media.json`

## Phase 3: US3 — screening and closing (P1)

- [ ] T009 [US3] Tests: closing with matches / closest / nobody, reminder once, vote refused after closing, close early with « the one »
- [ ] T010 [US3] Periodic job `media.watchparty_tick` in `backend/src/portalab/modules/media/module.py`; close and remind in the service; event `media.watchparty.closed`

## Phase 4: US4 + US5 — household, join, manage (P2)

- [ ] T011 [US4] Tests: child profile restrictions withdrawn on join; profiles brought by an invitee; answer, leave, add, move, cancel
- [ ] T012 [US5] Answer, leave, participants, move, cancel in service and router; calendar source `backend/src/portalab/modules/media/watchparty/calendar.py`
- [ ] T013 Privacy: erase and export in `backend/src/portalab/modules/media/participant.py`

## Phase 5: Frontend

- [ ] T014 [US1] `frontend/src/features/media/watchparty/api.ts` (queries, mutations, polling) after `npm run gen:api`
- [ ] T015 [US1] `WatchPartiesPage.tsx` (list) and `CreateParty.tsx` (what / who / when, presets, live count), routes in `frontend/src/shell/router/routes.tsx`
- [ ] T016 [US2] `PartyPage.tsx` + `PartyDeck.tsx` (Taste deck gesture, buttons, keys, undo, progress), matches and celebration, result
- [ ] T017 [US4] « Pass the phone » turn screen with `useSwitchProfile`; management (add, move, cancel, close with the one)
- [ ] T018 Media home card in `frontend/src/features/media/home/MediaHome.tsx`; Games « Together » card and parties in `frontend/src/features/games/GamesPage.tsx`; reward rules in `frontend/src/features/games/rewards.ts`; calendar icon in `frontend/src/features/calendar/MonthGrid.tsx`
- [ ] T019 Tests `frontend/tests/unit/media/watchparty.test.tsx` and `frontend/tests/a11y/watchparty.test.tsx`

## Phase 6: Polish

- [ ] T020 ruff, mypy, import-linter, Bandit, Semgrep; biome, typecheck, i18n check, api drift; full backend and frontend suites
- [ ] T021 Security review (IDOR on every route, vote secrecy, invitee scope, bounds); LAN rebuild and restart

## Dependencies

Phase 1 → Phase 2 → Phase 3 → Phase 4; Phase 5 needs the API of Phases 2–4 (T014 after T007/T012).
