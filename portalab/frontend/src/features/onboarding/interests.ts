import { useShellPreference } from "../../shell/preferences";

/**
 * What the member came for (the welcome's « What are you here for? »): the families of works left unticked
 * are kept out of their lists — the server leaves their titles out, the pages their kinds' tabs and rows.
 * Nothing is kept out while nothing is chosen; reading libraries hold magazines, manga and comics among
 * their books, so the four reading interests stand together. Kept in step with the server's
 * ``portalab.modules.media.interests``.
 */
export const INTERESTS_KEY = "shell.onboarding.interests";

export const INTERESTS = [
  { key: "movies", icon: "film" },
  { key: "series", icon: "tv" },
  { key: "books", icon: "book" },
  { key: "audiobooks", icon: "headphones" },
  { key: "magazines", icon: "newspaper" },
  { key: "manga", icon: "book-open" },
  { key: "comics", icon: "message-square" },
  { key: "retro_games", icon: "joystick" },
] as const;

const READING = ["books", "magazines", "manga", "comics"];
/** Each family of the question: its interests, the catalog kinds and the services it speaks for. */
const FAMILIES: Array<{ interests: string[]; kinds: string[]; connectors: string[] }> = [
  { interests: ["movies"], kinds: ["movie"], connectors: [] },
  { interests: ["series"], kinds: ["series", "season", "episode"], connectors: [] },
  { interests: READING, kinds: ["book", "comic", "manga", "magazine"], connectors: ["grimmory"] },
  { interests: ["audiobooks"], kinds: ["audiobook"], connectors: [] },
  { interests: ["retro_games"], kinds: ["game"], connectors: ["romm"] },
];
// the video services speak for films and series together: left out only when both are
const VIDEO = ["plex", "jellyfin", "emby", "tautulli", "seerr"];

/** The catalog kinds a member's interests leave out — none while nothing is chosen. */
export function ignoredKinds(chosen: readonly string[]): Set<string> {
  const known = chosen.filter((key) => INTERESTS.some((interest) => interest.key === key));
  if (!known.length) return new Set();
  return new Set(
    FAMILIES.filter((family) => !family.interests.some((i) => known.includes(i))).flatMap((f) => f.kinds),
  );
}

/** Whether a service (by its connector) only brings what the member did not come for. */
export function connectorIgnored(chosen: readonly string[], connector: string | null | undefined): boolean {
  const left = ignoredKinds(chosen);
  if (!left.size || !connector) return false;
  if (VIDEO.includes(connector)) return left.has("movie") && left.has("series");
  const family = FAMILIES.find((f) => f.connectors.includes(connector));
  return family ? family.kinds.every((kind) => left.has(kind)) : false;
}

/** The member's interests, and whether a kind of work is kept out of their lists. */
export function useInterests() {
  const [chosen, setChosen, ready] = useShellPreference<string[]>(INTERESTS_KEY, []);
  const list = Array.isArray(chosen) ? chosen : [];
  const left = ignoredKinds(list);
  return {
    chosen: list,
    setChosen,
    ready,
    wants: (kind: string) => !left.has(kind),
    wantsConnector: (connector: string | null | undefined) => !connectorIgnored(list, connector),
  };
}
