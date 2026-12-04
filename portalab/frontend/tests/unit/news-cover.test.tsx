import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Cover } from "../../src/features/news/cover";

// Issue 528: a newsletter's article cover — a wall of its posters (or an abstract backdrop) with its brand,
// title and period over it; decorative, the article's title stays the accessible name.

const ART = {
  brand: "Xenoportal",
  title: "Sorties Livres / Livres Audio",
  period: "du 2 nov. au 2 déc.",
  pictures: ["/api/v1/newsletters/pictures/tok/a", "/api/v1/newsletters/pictures/tok/b"],
};

describe("a newsletter's cover", () => {
  it("shows its posters, repeated to fill the wall, under its brand, title and period", () => {
    const { container } = render(<Cover seed="channel" art={ART} label="Newsletter" />);
    const cover = container.querySelector(".news-cover") as HTMLElement;
    expect(cover.dataset.art).toBe("posters");
    expect(cover.getAttribute("aria-hidden")).toBe("true");
    const posters = [...cover.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(posters).toHaveLength(10);
    expect(new Set(posters)).toEqual(new Set(ART.pictures));
    expect(cover.querySelectorAll("img[alt='']")).toHaveLength(10);
    expect(cover.querySelector(".news-cover__brand")?.textContent).toBe("Xenoportal");
    expect(cover.querySelector(".news-cover__title")?.textContent).toBe(ART.title);
    expect(cover.querySelector(".news-cover__period")?.textContent).toBe(ART.period);
    expect(cover.querySelector(".ds-icon")).toBeNull();
  });

  it("draws an abstract backdrop when the letter has no pictures", () => {
    const { container } = render(<Cover seed="x" art={{ title: "La lettre", pictures: [] }} />);
    const cover = container.querySelector(".news-cover") as HTMLElement;
    expect(cover.dataset.art).toBe("abstract");
    expect(cover.querySelector("svg.news-cover__abstract")).not.toBeNull();
    expect(cover.querySelector(".news-cover__brand")).toBeNull();
  });

  it("hides a poster that does not load (its tile's colours show)", () => {
    const { container } = render(<Cover seed="x" art={ART} />);
    const img = container.querySelector("img") as HTMLImageElement;
    img.dispatchEvent(new Event("error"));
    expect(img.hidden).toBe(true);
  });

  it("keeps the generated cover for an article that is not a letter", () => {
    const { container } = render(<Cover seed="x" />);
    const cover = container.querySelector(".news-cover") as HTMLElement;
    expect(cover.dataset.art).toBeUndefined();
    expect(cover.querySelector(".ds-icon")).not.toBeNull();
  });
});
