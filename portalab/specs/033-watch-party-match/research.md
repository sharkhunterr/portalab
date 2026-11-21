# Research: Watch Party Match

- **Where it lives** — Decision: Media owns it; Games shows a card. Rationale: the pool, cards, restrictions
  and title pages are Media's; Games has no extension point for other modules and modules cannot import each
  other. Alternatives: a Games party game (live rounds, join codes) — wrong shape for an asynchronous vote.
- **Pool draw** — Decision: filter in Python over the library's films or series (a few thousand rows, cached
  60 s), then a stable hash draw seeded by the party id. Rationale: one code path for the live count and the
  draw; deterministic. Alternative: SQL filters — duplicated logic with the catalog's, no gain at this size.
- **Restrictions** — Decision: exclude the union of `TitleGate.blocked(p)` of every participant (hidden or
  shown-locked alike: none may be watched by a restricted profile). Withdraw for everyone when a member joins.
- **Seen by all** — Decision: films finished (`user_progress.state = 'finished'`); series with every episode
  finished. Alternative: the taste's « known » set — heavier, includes judged titles.
- **Match timing** — Decision: re-evaluate the voted title after each vote and every title after a change of
  the joined set; `matched_at` never cleared. Undo refused for a vote that matched.
- **Live updates** — Decision: polling 3 s on an open party page, 30 s on lists. Rationale: meets the 5 s
  target with no new stream topic. Alternative: `publish_live` + SSE as Games does — later if needed.
- **Pass the phone** — Decision: `032`'s profile switch (PIN checked server-side), a neutral turn screen
  between turns. Rationale: votes are the acting profile's, nothing new to secure.
- **Rewards** — Decision: events `media.watchparty.finished` and `media.watchparty.closed` (`matched`)
  rewardable; two rules added to the Games proposals (XP 15 a finished deck, XP 20 a party closed with a
  match, 3 a day each).
