/** 027: the icon of a service by its connector (dashboard cards, the ticket form's service picker). */
export const CONNECTOR_ICON: Record<string, string> = {
  plex: "film",
  jellyfin: "film",
  emby: "film",
  tautulli: "chart",
  tracearr: "shield", // issue 682
  radarr: "clapperboard",
  sonarr: "tv",
  lidarr: "music",
  seerr: "inbox",
  overseerr: "inbox",
  jellyseerr: "inbox",
  grimmory: "book",
  hardcover: "book-open", // issue 362
  igdb: "gamepad", // issue 368
  audiobookshelf: "headphones",
  romm: "joystick",
  tmdb: "database",
  qbittorrent: "package",
  deluge: "package",
};

export function connectorIcon(connector: string | null | undefined): string {
  return CONNECTOR_ICON[connector ?? ""] ?? "server";
}
