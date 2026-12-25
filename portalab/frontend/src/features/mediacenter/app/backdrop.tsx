import { useEffect, useMemo, useState } from "react";
import type { Trailer } from "./trailer";

/** How long each backdrop stays before the next one fades in. */
export const BACKDROP_EVERY_MS = 8000;
/** At most this many backdrops take turns: enough variety without loading a dozen large images. */
const MOST = 6;

function stillPreferred(): boolean {
  return (
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

/**
 * A title's backdrop in the phone app, taking turns with its other backdrops (issue 620): every few seconds the
 * next one is loaded out of sight, then fades in over the one shown. One image only when there is nothing else
 * to show, when the member prefers less motion, or while the page is hidden. Issue 667: a trailer plays over them.
 */
export function TitleBackdrop({
  images,
  blur = false,
  trailer,
}: {
  images: readonly string[];
  blur?: boolean;
  trailer?: Trailer;
}) {
  const all = useMemo(() => [...new Set(images.filter(Boolean))].slice(0, MOST), [images]);
  const [shown, setShown] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [mounted, setMounted] = useState<ReadonlySet<number>>(() => new Set([0]));
  const turns = all.length > 1 && !blur && !stillPreferred();
  const covered = trailer?.live ?? false;

  useEffect(() => {
    if (!turns || covered) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setShown((current) => {
        const coming = (current + 1) % all.length;
        setNext(coming);
        setMounted((before) => (before.has(coming) ? before : new Set(before).add(coming)));
        return current;
      });
    }, BACKDROP_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [turns, covered, all.length]);

  // a backdrop seen before is already loaded: it fades in at once
  useEffect(() => {
    if (next === null || !mounted.has(next)) return;
    const image = document.querySelector<HTMLImageElement>(`.mc-title__backdrop img[data-index="${next}"]`);
    if (image?.complete && image.naturalWidth > 0) {
      const frame = window.requestAnimationFrame(() => {
        setShown(next);
        setNext(null);
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [next, mounted]);

  return (
    <div className="mc-title__backdrop" aria-hidden="true" data-turns={turns || undefined}>
      {all.map((src, index) =>
        mounted.has(index) ? (
          <img
            key={src}
            src={src}
            alt=""
            data-index={index}
            data-active={index === shown || undefined}
            data-blur={blur || undefined}
            onLoad={() => {
              if (index !== next) return;
              setShown(index);
              setNext(null);
            }}
          />
        ) : null,
      )}
      {trailer?.layer}
    </div>
  );
}
