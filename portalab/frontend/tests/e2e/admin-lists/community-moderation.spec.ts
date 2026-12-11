import { describeQueuePage, fulfill } from "./moderation-queues";

// Issue 601: /admin/community/moderation — the proposals waiting for a moderator, as cards or a compact list.

function proposal(id: string, title: string, kind: string, proposer: string | null, day: number) {
  return {
    id,
    kind,
    title,
    body_md: null,
    rendered_html: `<p>${title} : voici ce que je propose, pourquoi et comment on pourrait s'organiser pour le faire ensemble.</p>`,
    tags: [],
    status: "pending_moderation",
    help_wanted: false,
    help_note: null,
    proposer: proposer ? { id: `u-${id}`, display_name: proposer } : null,
    mine: false,
    votes: 0,
    my_vote: false,
    lifecycle: {},
    created_at: `2026-12-${String(day).padStart(2, "0")}T09:30:00Z`,
  };
}

const PROPOSALS = [
  proposal(
    "p1",
    "Une soirée cinéma en plein air dans le jardin partagé chaque premier samedi de l'été",
    "project",
    "Camille Durand-Lefebvre",
    10,
  ),
  proposal("p2", "Mode sombre pour le lecteur de livres", "feature", "Léa", 9),
  proposal("p3", "Club de lecture mensuel", "project", "Maximilien de Saint-Exupéry", 8),
  proposal("p4", "Recevoir un rappel la veille d'une séance", "feature", "Noé", 7),
  proposal("p5", "Atelier réparation de vélos", "project", null, 6),
  proposal("p6", "Exporter mes listes au format CSV", "feature", "Sam", 5),
  proposal("p7", "Tournoi de jeux rétro entre voisins", "project", "Inès", 4),
  proposal(
    "p8",
    "Sous-titres automatiques pour les vidéos de la médiathèque familiale",
    "feature",
    "Jules",
    3,
  ),
];

describeQueuePage({
  name: "community-moderation",
  path: "/admin/community/moderation",
  storageKey: "community.moderation",
  shown: "Club de lecture mensuel",
  tick: [/Mode sombre/, /Club de lecture/],
  stub: async (page) => {
    await page.route("**/api/v1/admin/community/moderation", (route) => route.fulfill(fulfill(PROPOSALS)));
  },
});
