import type { Place } from "./api";

/** The world map of the statistics (``world-map.json``: 1000 wide, from 84° north to 58° south). */
export const WORLD = { w: 1000, h: 394, north: 84, south: -58 } as const;
/** The frame is twice as wide as high, whatever it shows. */
const RATIO = 2;
const NEAREST = 110; // about forty degrees: a country and its neighbours, the outlines are no finer
const MARGIN = 1.35;

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Placed = Place & { x: number; y: number };

export const whole: Box = { x: 0, y: (WORLD.h - WORLD.w / RATIO) / 2, w: WORLD.w, h: WORLD.w / RATIO };

/** The places that have coordinates, on the map. */
export function onMap(places: Place[]): Placed[] {
  return places.flatMap((place) =>
    place.latitude === null || place.longitude === null
      ? []
      : [
          {
            ...place,
            x: ((place.longitude + 180) / 360) * WORLD.w,
            y: ((WORLD.north - place.latitude) / (WORLD.north - WORLD.south)) * WORLD.h,
          },
        ],
  );
}

/** The closest frame that holds them all; the whole world when they are spread over most of it. */
export function around(places: Placed[]): Box {
  if (!places.length) return whole;
  const xs = places.map((p) => p.x);
  const ys = places.map((p) => p.y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const w = Math.max(NEAREST, (right - left) * MARGIN, (bottom - top) * MARGIN * RATIO);
  if (w > WORLD.w * 0.6) return whole;
  const h = w / RATIO;
  return { x: (left + right) / 2 - w / 2, y: (top + bottom) / 2 - h / 2, w, h };
}

/** Where a place is in a frame, in percents of it. */
export const within = (place: Placed, box: Box) => ({
  left: ((place.x - box.x) / box.w) * 100,
  top: ((place.y - box.y) / box.h) * 100,
});

/** The first places named on the map, those whose name would cover another one's left out. */
export function named(places: Placed[], box: Box, most = 6): Set<string> {
  const kept: Array<{ key: string; left: number; top: number }> = [];
  for (const place of places) {
    const at = within(place, box);
    if (kept.length >= most) break;
    if (kept.some((k) => Math.abs(k.left - at.left) < 22 && Math.abs(k.top - at.top) < 9)) continue;
    kept.push({ key: placeKey(place), ...at });
  }
  return new Set(kept.map((k) => k.key));
}

export const placeKey = (place: Place) =>
  [place.city, place.country, place.latitude, place.longitude].join("|");
