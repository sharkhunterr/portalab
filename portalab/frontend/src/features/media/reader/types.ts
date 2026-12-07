import type { BookFormat, ReadingPosition } from "../books/api";
import type { Place, ReaderSettings } from "./session";

/** #21: what the reader's chrome asks of a view (EPUB, PDF, comic), whatever the format. */
export interface Heading {
  label: string;
  target: string; // a CFI or href (EPUB), a page number (PDF)
  depth: number;
  /** where it is in the reading order — the spine's section (EPUB), the page (PDF): the chapter being read is
   * the last heading at or before the reader's own ``order`` */
  order?: number | undefined;
  /** where it begins, as a share of the book (0–1): a notch in the progress bar */
  share?: number | undefined;
}

export interface Hit {
  target: string;
  excerpt: string;
}

export interface Controls {
  next(): void;
  prev(): void;
  goto(target: string): void;
  gotoPercent(share: number): void;
  search?: (query: string) => Promise<Hit[]>;
}

export interface ViewProps {
  ticket: string;
  objectId: string;
  format: BookFormat;
  resume: ReadingPosition | undefined;
  settings: ReaderSettings;
  onMoved(place: Place): void;
  onReady(toc: Heading[], controls: Controls): void;
  onFailed(): void;
}
