import { describeQueuePage, fulfill } from "./moderation-queues";

// Issue 601: /admin/media-requests — the members' requests as cards or as a compact list.

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

function request(
  id: string,
  title: string,
  kind: string,
  state: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    object_id: null,
    title,
    kind,
    state,
    requested_at: ago(Number(id.slice(1))),
    seasons: null,
    is4k: false,
    requester: { id: `u-${id}`, name: "Camille Durand-Lefebvre" },
    decidable: state === "pending",
    decision:
      state === "declined"
        ? { approved: false, reason: "Déjà disponible dans une meilleure édition.", at: ago(1) }
        : null,
    image_id: null,
    poster_ref: null,
    ...extra,
  };
}

const REQUESTS = [
  request("r1", "Le Seigneur des Anneaux : La Communauté de l'Anneau — version longue", "movie", "pending", {
    year: 2001,
    is4k: true,
  }),
  request("r2", "The Expanse", "series", "pending", { seasons: [4, 5, 6], year: 2015 }),
  request("r3", "Severance", "series", "pending", { year: 2022, requester: { id: "u3", name: "Léa" } }),
  request("r4", "Les Misérables, tome premier : Fantine", "book", "pending", {
    details: { language: "fr", edition: "Folio classique" },
    requester: null,
  }),
  request("r5", "The Legend of Zelda: Tears of the Kingdom", "game", "approved", {
    details: { platform: "Nintendo Switch" },
    year: 2023,
  }),
  request("r6", "Dune : Deuxième partie", "movie", "processing", { year: 2024, object_id: "m6" }),
  request("r7", "Arcane", "series", "available", { year: 2021, object_id: "m7" }),
  request("r8", "Interstellar", "movie", "declined", { year: 2014 }),
  request("r9", "Un film qui n'a jamais pu être trouvé par le gestionnaire", "movie", "failed", {
    year: 1987,
  }),
  request("r10", "Oppenheimer", "movie", "cancelled", { year: 2023 }),
];

describeQueuePage({
  name: "media-requests",
  path: "/admin/media-requests?tab=all",
  storageKey: "media.requests",
  shown: "Severance",
  tick: [/The Expanse/, /Severance/],
  stub: async (page) => {
    await page.route("**/api/v1/admin/media/requests**", (route) =>
      route.fulfill(fulfill({ items: REQUESTS })),
    );
  },
});
