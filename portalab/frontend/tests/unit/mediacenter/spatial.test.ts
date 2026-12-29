import { describe, expect, it } from "vitest";
import { nextOf } from "../../../src/features/mediacenter/spatial";

// POC « Media Center »: a remote's arrows move along a row, then to the nearest title of the next row.
function at(name: string, x: number, y: number, w = 100, h = 150): HTMLElement {
  const el = document.createElement("button");
  el.dataset.name = name;
  el.getBoundingClientRect = () =>
    ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y }) as DOMRect;
  return el;
}

describe("the remote's arrows", () => {
  const a1 = at("a1", 0, 0);
  const a2 = at("a2", 120, 0);
  const a3 = at("a3", 240, 0);
  const b1 = at("b1", 0, 200);
  const b2 = at("b2", 130, 200);
  const b3 = at("b3", 260, 200);
  const all = [a1, a2, a3, b1, b2, b3];

  it("moves along the row", () => {
    expect(nextOf(a1, all, "right")).toBe(a2);
    expect(nextOf(a3, all, "left")).toBe(a2);
    expect(nextOf(a3, all, "right")).toBeNull(); // the row's end
  });

  it("goes to the closest title of the next row", () => {
    expect(nextOf(a2, all, "down")).toBe(b2);
    expect(nextOf(b3, all, "up")).toBe(a3);
    expect(nextOf(a1, all, "up")).toBeNull();
  });

  it("does not jump over a short row for a longer one below it", () => {
    const far = at("far", 1500, 0);
    const short = at("short", 0, 200);
    const below = at("below", 1500, 400);
    expect(nextOf(far, [far, short, below], "down")).toBe(short);
  });
});
