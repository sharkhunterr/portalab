/** The level curve (``base · (level − 1)^exponent`` XP), as a continuous level: what the charts draw. */
export function levelAt(xp: number, base: number, exponent: number): number {
  return xp <= 0 ? 1 : 1 + (xp / base) ** (1 / exponent);
}

export function xpFor(level: number, base: number, exponent: number): number {
  return level <= 1 ? 0 : base * (level - 1) ** exponent;
}

export const FALLBACK_RATE = 50; // XP a day, when nobody earned anything yet
