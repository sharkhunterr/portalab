# Contract: Watch Parties API (`/api/v1/me/watch-parties`, permission `media.watchparty.use`)

Every route acts as the acting user (a household profile when one is active). A party is visible only to its
participants (any state); others get 404 `watchparty.not_found`.

| Method & path | Who | Body → answer |
|---|---|---|
| GET `/facets?kind=movie` | any | → `{total, genres[], countries[], languages[], year_min, year_max}` — values present in the libraries |
| POST `/preview` | any | `{kind, filters, members[], profiles[]}` → `{count}` — titles kept by the filters and every listed participant's restrictions |
| GET `/invitable?q=` | any | → `{members[{id, display_name, has_avatar}], profiles[{id, display_name, color}]}` — members I can see in the community, my household's profiles |
| POST `` | any | `{kind, filters, deck_size=30, rule_min?, screening_at, members[], profiles[]}` → 201 `{id}`; 400 `watchparty.filters` / `watchparty.deck_size` / `watchparty.rule` / `watchparty.screening` / `watchparty.too_few` (`count`) / `watchparty.invitee` |
| GET `` | any | → `{items[PartySummary]}` — open first (by screening time), then the last 20 closed or cancelled |
| GET `/{id}` | participant | → `PartyView` |
| GET `/{id}/deck` | joined | → `{total, answered, cards[DeckCard]}` — the titles I have not answered, in my order |
| POST `/{id}/votes` | joined, open | `{object_id, liked}` → `{answered, total, finished, match: MatchOut?}`; 409 `watchparty.closed`, 404 `watchparty.not_in_pool` |
| DELETE `/{id}/votes/last` | joined, open | → `{object_id}`; 409 `watchparty.undo_match` (that vote made a match), 404 `watchparty.nothing_to_undo` |
| POST `/{id}/answer` | invited | `{accept, profiles[]}` → 204 |
| POST `/{id}/leave` | joined (not the creator) | → 204 |
| POST `/{id}/participants` | creator, open | `{members[], profiles[]}` → 204 |
| PATCH `/{id}` | creator, open | `{screening_at?, chosen_id?}` → 204 (`chosen_id` must be a match) |
| POST `/{id}/close` | creator, open | `{chosen_id}` → 204 — « We have our title » |
| POST `/{id}/cancel` | creator, open | → 204 |

`PartySummary`: `{id, kind, state, screening_at, creator{id, display_name}, me{state, answered, total,
finished}, participants, matches, chosen?: Card}`.

`PartyView`: `PartySummary` + `{rule_min, deck_size, filters, can_manage, participants[{id, display_name,
state, finished, profile}] (participants_list), household[] (my household's joined profiles: « Pass the phone »), match_list[MatchOut] (every match, told to all participants),
result?: {matches[Tally], closest[Tally], nobody}}`. No route tells another participant's vote on a title
before it is a match or the party is closed; tallies (`likes`) are given for matches and after closing only.

`DeckCard`: `{id, kind, title, year, image_id, genres[], overview, rating, runtime, seasons, age}`.
`MatchOut`: `{card: DeckCard, likes, matched_at}`. `Tally`: `{card: DeckCard, likes}`.

## Notifications (category `media.watchparty`)

`watchparty:notify.invited` (invitee), `.answered` (creator: accepted / declined), `.matched` (every joined
participant), `.reminder` (joined, not finished, two hours before), `.moved` (screening time changed),
`.cancelled`, `.closed` (result).

## Events (outbox)

`media.watchparty.finished` `{party_id, user_id}` — a participant answered the whole pool;
`media.watchparty.matched` `{party_id, object_id, participants[]}`; `media.watchparty.closed` `{party_id,
matched: bool, participants[]}`. Reward rules (`013`) read the first and the last (bounded per day).

## Calendar

Source `media.watchparty`: each open or closed party at its screening time, for its joined participants —
title « What are we watching? » or « the one »'s title once chosen.
