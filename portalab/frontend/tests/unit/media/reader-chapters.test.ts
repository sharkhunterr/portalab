import { describe, expect, it, vi } from "vitest";

// The reader shows the chapter being read (marked in the contents, named under the page, its neighbours a tap
// away): the heading at the furthest place in the reading order the reader has reached — a section (EPUB) or
// a page (PDF) — the first of a section's headings when it holds several.

vi.mock("../../../src/features/media/reader/EpubView", () => ({ EpubView: () => null }));
vi.mock("../../../src/features/media/reader/PdfView", () => ({ PdfView: () => null }));

import { chapterOf } from "../../../src/features/media/reader/ReaderPage";
import type { Heading } from "../../../src/features/media/reader/types";

const h = (label: string, order?: number, depth = 0): Heading => ({ label, target: label, depth, order });

describe("the chapter being read", () => {
  const toc = [h("Cover", 0), h("One", 2), h("One, part 2", 2, 1), h("Two", 5), h("Notes")];

  it("is the last heading begun", () => {
    expect(chapterOf(toc, 0)).toBe(0);
    expect(chapterOf(toc, 3)).toBe(1);
    expect(chapterOf(toc, 9)).toBe(3);
  });

  it("is the first of a section's headings, none before the first, none without a place", () => {
    expect(chapterOf(toc, 2)).toBe(1);
    expect(chapterOf([h("One", 4)], 1)).toBe(-1);
    expect(chapterOf(toc, null)).toBe(-1);
  });
});
