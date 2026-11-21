# Feature Specification: Watch Party Match (Choosing a Film or a Series Together by Swiping)

**Feature Branch**: `033-watch-party-match`
**Created**: 2026-11-21
**Status**: Draft
**Issue**: #516
**Input**: User description: "A concept to choose a film with several people on a swipe principle, like Tinder.
The one who starts the event defines whether it is all genres, country, year, rating… fully configurable, and
selects the members / guest profiles and a deadline. After that, it matches or not. It must be super intuitive
and smooth." Refined the same day: "Only titles present (in the libraries); then it is configurable —
unanimity first, but a configurable majority is possible; the event ends at the screening date defined by the
creator; selectable for films or series." Then: "Maybe put it in the Media page and/or the Games page (mini
game), you decide what fits best."

## Role of This Document

This spec adds **watch parties** to Media (`024`): a member gathers people — other members and household
profiles (`032`) — to pick together, by swiping, a film or a series of the libraries to watch at a set date.
It works with Identity (`002`), Roles & Permissions (`003`), Notifications (`010`), the Calendar (`011`),
Community (`012`), Economy & Progression and its Games (`013`) and Privacy (`021`). It reuses the gesture and feel of the Taste deck (one card at a time,
swiped or answered with buttons and keys). It changes nothing in any connected service: Plex, Jellyfin and the
request services are only read, never written.

### Principles (normative)

- **Only what can be watched**: the pool holds titles present in the connected libraries, nothing else — no
  title to request, no title missing from every library.
- **Everyone sees the same pool**: once the party starts, the set of titles is fixed and shared; each
  participant goes through it in an order of their own.
- **Nobody is influenced**: a participant never sees how others voted on a title until it is a match, or until
  the party closes.
- **The most restricted participant sets the limits**: no participant can be shown, through a party, a title
  their own restrictions forbid — so the whole pool respects every participant's restrictions.
- **The screening date ends it**: the party is open until the screening date and time its creator set; then
  its result is final.
- **Nothing changes for a member who never uses it.**

## Clarifications

### Session 2026-11-21

- Q: Where do the titles come from? → A (owner): only titles present in the libraries. Decided by default: a
  film is present when at least one library holds it; a series when at least one library holds at least one of
  its episodes; a title the member cannot reach in any library they have access to is left out.
- Q: When is a title a match? → A (owner): unanimity by default; the creator may choose a majority instead,
  configurable. Decided by default: the majority is a minimum number of « like » among the participants who
  joined, from just over half up to everyone (never fewer than 2); a party with 2 participants is always
  unanimous.
- Q: When does the party end? → A (owner): at the screening date and time the creator sets. Decided by
  default: a match does not end it — swiping goes on, and several titles may match; the creator may close it
  early (« We have our title ») or move the screening date while it is open.
- Q: Films or series? → A (owner): the creator chooses one kind per party — films or series, never mixed.
- Q: What is the result? → Decided by default: at closing, the matches ranked by number of « like » (ties
  broken by the libraries' rating, then the title); without any match, the three best-liked titles are shown
  as « the closest »; the creator may mark one title as « the one » before or at closing, and that title is
  what the calendar and the reminders show.
- Q: How large is the pool? → Decided by default: the creator sets the deck size (10 to 100, 30 by default);
  when more titles match the filters, Portalab draws that many at random among them; when fewer match, they all
  go in. A party needs at least 5 titles to start.
- Q: Who can be invited? → Decided by default: members the creator can see in the community (`012`, `021`),
  and the profiles of the creator's own household. An invited member who has a household chooses, on
  accepting, which of their profiles join with them. A profile hidden from the community cannot be invited
  from outside its household.
- Q: How does a profile without a device of its own swipe? → Decided by default: a « Pass the phone » mode on
  any device of its household: a turn screen names who swipes next (asking their PIN when they have one, as
  `032` does), and nothing of the previous person's choices stays on screen.
- Q: Which titles are left out besides the filters? → Decided by default: titles every participant has already
  seen (from the plays Portalab knows), unless the creator includes them (« Include titles everyone has
  seen »); titles a participant's restrictions forbid (age rating, kept-out genres, hidden titles), without
  saying whose restriction removed them.
- Q: Can a vote be changed? → Decided by default: the last swipe can be undone until the next one, unless it
  completed a match (a match announced stays). Earlier votes are final.
- Q: Where does it live, Media or Games? → A (owner): « you decide ». Decided: its home is in **Media** (it is
  about what to watch: library titles, title pages, the Taste deck's gesture), named « On regarde quoi ? » /
  « What are we watching? »; it is reached from three doors that lead to the same place: a card on the Media
  home (above the taste rows, with the parties waiting for my swipes), a game card in the « Together » section
  of **Games** (as a party game played at one's own pace), and the invitation notification. Its invitations
  and open parties also show on the Games hub's party list, so whoever looks for something to play together
  finds it. It is not a Games *party* (no join code, no rounds, no live host screen): those stay as they are.
- Q: Rewards? → Decided (revised with the Games door): small rewards through Games' reward rules (`013`), so
  administrators change or retire them like any other: XP for a finished deck, a bonus to every participant
  when the party closes with a match; bounded per day; nothing for creating or for a cancelled party. No Coins
  by default.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start a party in a few taps (Priority: P1)

A member wants to pick a film for Saturday night with their partner and a friend. They open « Watch party »,
tap « New », keep « Films », tap the « Family evening » preset (or open the filters: genres, countries, years,
minimum rating, duration, age rating…) and see live how many titles of the libraries match. They pick the
participants, set Saturday 20:30 as the screening time, and start. The invitees are notified.

**Why this priority**: without creation there is no party; it must be fast enough to be done on the sofa.

**Independent Test**: create a party with a preset and with custom filters; check the live count follows the
filters, that only library titles are counted, and that invitees receive the invitation.

**Acceptance Scenarios**:

1. **Given** a member on their phone, **When** they create a party with a preset, two invitees and a screening
   time, **Then** it takes three screens (what, who, when) and the invitees are notified.
2. **Given** the filter screen, **When** the member changes any filter, **Then** the count of matching titles
   updates within a second, and « Start » is disabled with an explanation while fewer than 5 titles match.
3. **Given** a party for series, **When** its pool is built, **Then** it holds only series, each present in a
   library with at least one episode.
4. **Given** filters matching 400 titles and a deck size of 30, **When** the party starts, **Then** its pool is
   30 titles drawn among the 400, the same for every participant.

---

### User Story 2 - Swipe and match (Priority: P1)

Each participant opens the party and goes through the deck: poster, title, year, duration, genres, rating, a
short synopsis. Right (or the heart button, or →) means « I'd watch it », left (or ✕, or ←) « not tonight ».
A progress indicator shows how far they are; the last swipe can be undone. When a title reaches the match
rule, everyone sees a celebration and gets a notification.

**Why this priority**: the swipe and the match are the heart of the feature.

**Independent Test**: three participants swipe the same pool; check a title liked by all three becomes a
match for all, that nobody saw the others' votes before, and that the deck works by touch, buttons and keys.

**Acceptance Scenarios**:

1. **Given** a unanimous party of three, **When** the third participant likes a title the two others liked,
   **Then** it is a match: the third sees the celebration at once, the others within a few seconds and by
   notification.
2. **Given** a title only two of three liked so far, **When** a participant looks at it, **Then** nothing tells
   them how the others voted.
3. **Given** a participant who just swiped, **When** they tap « Undo », **Then** the card comes back and their
   vote is withdrawn — unless that vote completed a match.
4. **Given** a participant who finished the deck, **When** they open the party, **Then** they see « You're
   done », the matches so far, and how many participants are still swiping (not their votes).
5. **Given** a party set to « at least 3 of 4 », **When** three participants like a title, **Then** it is a
   match even if the fourth has not voted on it yet or did not like it.

---

### User Story 3 - The screening comes and the party closes (Priority: P1)

At the screening time the party closes. Everyone sees the result: the matches ranked, or, without any, the
three best-liked titles. The title chosen as « the one » leads to its page in Portalab, from which it can be
played as any title. Before that, a reminder reached those who had not finished their deck.

**Why this priority**: the party must end with an answer, never a dead end.

**Independent Test**: let a party reach its screening time with and without a match; check the result, the
reminder and that no vote is accepted after closing.

**Acceptance Scenarios**:

1. **Given** a party with two matches, **When** the screening time comes, **Then** it closes and shows both,
   ranked, the one marked « the one » first.
2. **Given** a party without match, **When** it closes, **Then** the three best-liked titles are shown as « the
   closest », and how many liked each one.
3. **Given** a participant who has not finished their deck, **When** the screening is two hours away, **Then**
   they receive one reminder.
4. **Given** a closed party, **When** a participant tries to vote, **Then** the vote is refused and the result
   is shown.
5. **Given** an open party, **When** its creator taps « We have our title » on a match, **Then** the party
   closes early with that title as « the one ».

---

### User Story 4 - The household swipes on one phone (Priority: P2)

A parent starts a party with the two children's profiles of their household. The children have no phone of
their own: on the tablet, « Pass the phone » shows « Léa's turn »; Léa swipes her deck (after her PIN if she
has one), then hands over to « Tom's turn ». The pool holds no title above the youngest child's age rating.

**Why this priority**: family evenings are a main use, but parties among members already deliver value.

**Independent Test**: a party with a master and two child profiles of different ages; check the pool respects
the strictest restrictions and that turns on one device keep each person's votes apart.

**Acceptance Scenarios**:

1. **Given** a child profile limited to 10+ among the participants, **When** the pool is built, **Then** no
   title rated above 10+ (and none of its kept-out genres or hidden titles) is in it, for anyone.
2. **Given** « Pass the phone », **When** a turn ends, **Then** a neutral turn screen names the next person
   and nothing of the previous person's choices stays on screen.
3. **Given** a profile with a PIN, **When** its turn starts, **Then** its PIN is asked first.
4. **Given** the filter screen, **When** a restriction removes titles, **Then** the count reflects it without
   saying whose restriction it is.

---

### User Story 5 - Join, decline, follow and manage (Priority: P2)

An invitee accepts or declines from the notification or the party page; an invitee with a household chooses
which profiles join. The party appears in each participant's calendar at the screening date. The creator can
add participants, move the screening date or cancel the party while it is open.

**Why this priority**: needed for real-life use, after the core loop.

**Independent Test**: invite, accept with profiles, decline, add someone, move the date, cancel; check
notifications, calendar entries and match counts follow.

**Acceptance Scenarios**:

1. **Given** an invitation, **When** the invitee declines, **Then** they are no longer counted for matches and
   the creator is told.
2. **Given** an invited member with a household, **When** they accept, **Then** they choose which of their
   profiles join, and each joining profile has a deck of its own.
3. **Given** a unanimous party, **When** a participant leaves or declines, **Then** titles liked by all the
   remaining participants become matches.
4. **Given** an open party, **When** the creator moves the screening time, **Then** every participant's
   calendar and reminders follow, and they are notified.
5. **Given** an open party, **When** the creator cancels it, **Then** participants are notified and it leaves
   their calendar; it stays readable in their history as cancelled.

---

### Edge Cases

- A title of the pool leaves every library during the party: it stays in the pool but is marked
  « no longer available » and cannot be « the one »; it is not drawn again.
- The creator's own restrictions or a participant's restrictions leave fewer than 5 titles: the party cannot
  start, and the creator is told to widen the filters (without naming whose restriction it is).
- A participant joins late: they get the same pool, matches already announced included (a match is told to
  everyone); those titles still come in their deck, and their vote only adds to the tally.
- Nobody but the creator accepts before the screening time: the party closes without result and says so.
- The screening time is in the past or less than 15 minutes away when creating: refused with a clear message.
- Two parties at the same time: allowed; each has its own pool and votes.
- A member is removed or suspended during a party: their votes are withdrawn and the matches recomputed.
- A profile is deleted from its household during a party: same as a participant leaving.
- Offline for a moment while swiping: swipes made are kept and sent when the connection returns; the deck
  never loses a vote.
- The creator leaves Portalab (account deleted): their open parties are cancelled and participants notified.

## Requirements *(mandatory)*

### Functional Requirements

**Creating a party**

- **FR-001**: An active member with the « watch parties » permission MUST be able to create a party: a kind
  (films or series), filters, a deck size, participants, a match rule and a screening date and time.
- **FR-002**: The pool MUST hold only titles of the chosen kind present in at least one connected library the
  creator can reach; nothing outside the libraries can ever be in it.
- **FR-003**: Filters MUST cover at least: genres (include any of / exclude), countries of production, original
  language, release year range, minimum rating, duration range (films) or number of seasons (series), maximum
  age rating, and « include titles everyone has seen ». Every filter is optional; no filter means
  all titles of the kind.
- **FR-004**: Creation MUST offer one-tap presets (at least « Family evening », « Recent hits », « Classics »,
  « Short tonight », « Surprise me ») that fill the filters, which stay editable.
- **FR-005**: The creation screens MUST show live the number of titles matching the filters and the current
  participants' restrictions, and MUST block starting with an explanation below 5 titles.
- **FR-006**: The deck size MUST be settable from 10 to 100 (30 by default); when more titles match, the pool
  is a random draw of that size, fixed at start and identical for every participant.
- **FR-007**: The match rule MUST be « everyone » by default; the creator MAY choose a minimum number of likes
  from just over half of the participants up to all of them, never fewer than 2.
- **FR-008**: The screening date and time MUST be at least 15 minutes ahead at creation; the creator MAY move
  it while the party is open.

**Where it lives**

- **FR-008a**: The feature MUST have its home in Media, and MUST be reachable from a card on the Media home
  (showing the parties waiting for my swipes), from a game card in the « Together » section of the Games hub,
  and from its notifications; every door leads to the same parties.
- **FR-008b**: The Games hub's list of my parties MUST include my open watch parties, marked as such, next to
  the game parties.

**Participants**

- **FR-009**: The creator MUST be able to invite members they can see in the community and profiles of their
  own household; invitees MUST be notified and MUST be able to accept or decline.
- **FR-010**: An invited member with a household MUST choose, on accepting, which of their profiles join; each
  joining profile is a participant of its own.
- **FR-011**: The pool MUST respect every participant's restrictions (age rating, kept-out genres, hidden
  titles); when a participant joins, titles their restrictions forbid MUST be withdrawn from the pool for
  everyone, and the pool MUST never reveal whose restriction removed a title.
- **FR-012**: Titles every participant has already seen MUST be left out unless the creator included them.
- **FR-013**: A « Pass the phone » mode MUST let several participants of one household swipe in turns on one
  device, with a neutral turn screen between turns and the PIN of a protected profile asked at its turn.

**Swiping**

- **FR-014**: Each participant MUST go through the whole pool one card at a time, in an order of their own,
  answering « like » or « not tonight » by swiping, with buttons, or with the arrow keys.
- **FR-015**: A card MUST show the poster, title, year, duration (or seasons), genres, rating, age rating and a
  short synopsis, and MAY open the title's page without losing the place in the deck.
- **FR-016**: The deck MUST show progress (answered / total) and MUST allow undoing the last answer until the
  next one, unless that answer completed a match.
- **FR-017**: A participant MUST NOT see any other participant's vote on a title before that title is a match
  or the party is closed; they MAY see how many participants have finished.
- **FR-018**: Answers made while offline MUST be kept and sent once the connection returns, without loss or
  duplicate.

**Matches and result**

- **FR-019**: A title MUST become a match as soon as it reaches the match rule among the participants who
  joined; every participant MUST see it within 5 seconds while the party is open on their screen and MUST be
  notified.
- **FR-020**: When a participant leaves, declines or is removed, matches MUST be recomputed with the remaining
  participants.
- **FR-021**: The creator MUST be able to mark one match as « the one », and MAY close the party early with it.
- **FR-022**: At the screening time the party MUST close: votes stop, and the result shows the matches ranked
  by likes (ties: rating, then title), « the one » first, or, without any match, the three best-liked titles
  as « the closest » with their number of likes.
- **FR-023**: After closing, each participant MAY see the full tally per title (likes count only, not who
  voted what), and each title of the result MUST lead to its page in Portalab.

**Notifications, calendar, management**

- **FR-024**: Notifications MUST be sent for: invitation, acceptance or refusal (to the creator), each match,
  a reminder two hours before the screening to participants who have not finished, a moved screening, a
  cancellation, and the result at closing — following each member's notification preferences.
- **FR-025**: An open or closed party MUST appear in each participant's calendar at its screening date, with
  « the one » once chosen.
- **FR-026**: The creator MUST be able to add participants, move the screening date and cancel the party
  while it is open; a cancelled or closed party stays in the participants' history.
- **FR-026a**: Finishing one's deck and taking part in a party that closes with a match MUST be reported to
  the economy as game events, rewarded by default rules (XP, bounded per day) that administrators can change or
  retire; creating, cancelling or a party without match MUST give nothing.
- **FR-027**: Every party list MUST show only parties the viewer takes part in; nothing of a party is visible
  to non-participants.

**Experience**

- **FR-028**: Every screen of the feature MUST work one-handed on a phone first, and on tablet and desktop;
  card gestures follow the finger with no perceptible lag and give haptic feedback where the device allows.
- **FR-029**: All texts MUST be available in English and French, and the feature MUST meet the accessibility
  level of the rest of Portalab (every swipe action reachable without a gesture).

### Key Entities

- **Watch party**: created by a member; kind (film or series), filters, deck size, match rule, screening date
  and time, state (open, closed, cancelled), « the one » when chosen.
- **Pool title**: a library title drawn for a party; available or « no longer available ».
- **Participant**: a member or a household profile taking part; state (invited, joined, declined, left), with
  progress through the deck.
- **Vote**: a participant's answer on a pool title (like / not tonight), undoable only while it is their last.
- **Match**: a pool title that reached the party's rule; its number of likes.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member creates a party with a preset in under 60 seconds on a phone, and with custom filters in
  under 2 minutes.
- **SC-002**: A participant goes through a 30-card deck in under 3 minutes; every card moves with the finger
  without visible lag, and the next card is already shown when the previous one leaves.
- **SC-003**: Every participant sees a new match within 5 seconds while the party is open on their screen.
- **SC-004**: Across tests, 0 titles absent from the libraries and 0 titles forbidden by a participant's
  restrictions appear in any pool.
- **SC-005**: No participant can learn another's vote on a title before it matches or the party closes (verified
  on every screen and response a participant can reach).
- **SC-006**: 100 % of parties end with a result screen (matches, « the closest » or « nobody joined ») at the
  screening time.
- **SC-007**: In a first-use test, at least 9 participants out of 10 vote on their first card without any
  explanation.

## Assumptions

- The libraries' titles, their metadata (genres, countries, languages, year, rating, duration, seasons, age
  rating) and plays come from what Media (`024`) already knows; no new connection to Plex or Jellyfin is made.
- « Already seen » uses the plays Portalab knows for each participant (the master's linked accounts, and a
  profile's plays through the portal as `032` defines).
- Household profiles, their restrictions and PINs are those of `032`; the strictest age of a title is the one
  `032` computes.
- Members can be invited only if Privacy (`021`) and Community (`012`) let the creator see them.
- A new « watch parties » permission is granted to members by default and can be withdrawn by an
  administrator; restricted profiles may be kept out of creating parties by their master (« features kept
  out »), while still being invitable.
- Parties and their votes are kept 90 days after closing, then only the result stays in the history.
- Rewards go through the existing Games reward rules; playback itself is not started by the party (the title's
  page plays it as today).
- Swipe gestures, card layout and feedback follow the existing Taste deck so the feature feels familiar.
