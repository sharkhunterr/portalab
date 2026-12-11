import { describeQueuePage, fulfill } from "./moderation-queues";

// Issue 601: /admin/gamification/abuse — the withheld rewards waiting for a decision, as cards or a list.

const MEMBERS = [
  { id: "0190f0a0-0000-7000-8000-0000000000a1", login: "camille", display_name: "Camille Durand-Lefebvre" },
  { id: "0190f0a0-0000-7000-8000-0000000000a2", login: "lea", display_name: "Léa" },
  {
    id: "0190f0a0-0000-7000-8000-0000000000a3",
    login: "maximilien",
    display_name: "Maximilien de Saint-Exupéry",
  },
  { id: "0190f0a0-0000-7000-8000-0000000000a4", login: "noe", display_name: null },
];

function flag(id: string, kind: string, member: number, hour: number, withheld: number) {
  return {
    id,
    user_id: MEMBERS[member]?.id ?? "0190f0a0-0000-7000-8000-0000000000ff", // an id no longer listed
    kind,
    window_start: `2026-12-${String(10 - Math.floor(hour / 24)).padStart(2, "0")}T${String(hour % 24).padStart(2, "0")}:00:00Z`,
    evidence: {},
    status: "open",
    created_at: "2026-12-10T12:00:00Z",
    withheld: Array.from({ length: withheld }, (_, i) => ({
      id: `${id}-w${i}`,
      value: i % 2 ? "xp" : "coins",
      amount: 25,
      rule: "media.watched",
      status: "pending",
      occurred_at: "2026-12-10T12:00:00Z",
    })),
  };
}

const FLAGS = [
  flag("f1", "coins_per_day", 0, 0, 12),
  flag("f2", "grants_per_hour", 1, 14, 3),
  flag("f3", "grants_per_hour", 2, 15, 1),
  flag("f4", "coins_per_day", 3, 30, 7),
  flag("f5", "grants_per_hour", 0, 40, 2),
  flag("f6", "coins_per_day", 9, 50, 5),
  flag("f7", "coins_per_day", 1, 61, 4),
];

describeQueuePage({
  name: "gamification-abuse",
  path: "/admin/gamification/abuse",
  storageKey: "gamification.anomalies",
  shown: "Too many Coins in a day",
  tick: [/Too many grants in an hour.*Léa/, /Maximilien/],
  stub: async (page) => {
    await page.route("**/api/v1/admin/economy/anomalies**", (route) => route.fulfill(fulfill(FLAGS)));
    await page.route(/\/api\/v1\/users(\?|$)/, (route) =>
      route.fulfill(fulfill({ items: MEMBERS, next_cursor: null })),
    );
  },
});
