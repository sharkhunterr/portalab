import { createContext, useContext } from "react";

/**
 * Issue 620: where the games live — the portal's ``/games``, or the phone app's ``/app/play/games`` — so a
 * party opened, joined or left from inside the app stays in the app.
 */
export const GamesBase = createContext("/games");

/** An address under the games' home (``""`` for the home itself). */
export function useGamesPath(): (path?: string) => string {
  const base = useContext(GamesBase);
  return (path = "") => `${base}${path}`;
}
