# Data Model: Watch Party Match

All tables live in the `media` schema (migration `media_0027_watch_parties`). Classification for privacy
(`021`): rows keyed by a member are `personal` and follow the member's deletion (memberships and votes deleted,
a creator's open parties cancelled).

## media.watch_parties

| Column | Type | Notes |
|---|---|---|
| id | uuid PK | UUIDv7 |
| creator_id | uuid | the member who created it (acting user: a profile may create one) |
| kind | varchar(8) | `movie` or `series` (check) |
| filters | jsonb | `Filters.dump()`: genres, without_genres, countries, languages, year_from/to, min_rating, runtime_min/max, seasons_max, max_age, include_seen |
| deck_size | int | 10–100 (check) |
| rule_min | int null | null: everyone; else the minimum number of likes (≥ 2) |
| screening_at | timestamptz | the party closes then |
| state | varchar(10) | `open` → `closed` / `cancelled` (check) |
| chosen_id | uuid null → objects | « the one » (a match) |
| reminded | bool | the two-hour reminder was sent |
| result | jsonb null | frozen at closing: matches, closest, nobody |
| created_at, updated_at, closed_at | timestamptz | |

Index: (`state`, `screening_at`) for the closing job.

## media.watch_party_members

| Column | Type | Notes |
|---|---|---|
| party_id | uuid → watch_parties (cascade) | PK part |
| user_id | uuid | PK part — a member or a household profile |
| state | varchar(10) | `invited` → `joined` / `declined`; `joined` → `left` (check) |
| via | uuid null | the member a household profile came with (the creator, or the invited member who brought it) |
| finished_at | timestamptz null | the participant answered every title of the pool |
| created_at, updated_at | timestamptz | |

Index: (`user_id`, `state`) for « my parties ».

## media.watch_party_titles

| Column | Type | Notes |
|---|---|---|
| party_id | uuid → watch_parties (cascade) | PK part |
| object_id | uuid → objects | PK part |
| withdrawn | bool | a joining participant's restrictions keep it out (for everyone) |
| unavailable | bool | it left every library during the party |
| matched_at | timestamptz null | set once, when it reached the rule — a match stays |

## media.watch_party_votes

| Column | Type | Notes |
|---|---|---|
| party_id, user_id, object_id | uuid | PK |
| liked | bool | like / not tonight |
| at | timestamptz | the latest vote of a participant is the only one that can be undone |

## State transitions

- Party: `open` → `closed` (screening time reached, or « We have our title ») · `open` → `cancelled` (creator,
  or creator's account deleted). Nothing reopens.
- Member: `invited` → `joined` | `declined`; `joined` → `left`. Profiles of the creator's household and
  profiles brought by an accepting member start `joined`.
- Title: `matched_at` set when `likes ≥ needed(rule_min, joined)` (re-evaluated on every vote and when the
  joined set changes); never cleared.
