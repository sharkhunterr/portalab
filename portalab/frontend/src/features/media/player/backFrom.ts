/**
 * Issue 548: where a player (a film, a book, a game) leads back to — the phone app's page of the title
 * (``/app/…``), the TV's (``/tv/…``), else the portal's page of the title.
 */
export function inMediaCenter(): boolean {
  return /^\/(app|tv)\//.test(window.location.pathname ?? "");
}

export function backFrom(objectId: string): string {
  const path = window.location.pathname ?? "";
  if (path.startsWith("/app/")) return `/app/title/${objectId}`;
  if (path.startsWith("/tv/")) return `/tv/title/${objectId}`;
  return `/media/${objectId}`;
}
