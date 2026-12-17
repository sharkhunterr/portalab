import { type RefObject, useEffect } from "react";

/**
 * The portal's plain tables inside the app's administration (issue 640): a phone has no room for columns, so each
 * row becomes one of the app's rows — every cell carries its column's name (``data-label``), which the app's
 * styles show over its value (see ``.mc-table`` in admin.css). The kit's own tables (``.admin-table``) already
 * label their cells. Pages render their tables late and anew: the labels follow, once a frame at most.
 * Short cells pair up two by two under the heading; a long one (``data-wide``) takes its whole line.
 */
/** a cell too long to share its line: a sentence, several blocks, a set of buttons */
function isWide(cell: Element): boolean {
  if ((cell.getAttribute("colspan") ?? "1") !== "1") return true;
  if ((cell.textContent?.trim().length ?? 0) > 24) return true;
  if (cell.querySelectorAll("button:not(.ds-link), a.ds-button").length > 1) return true;
  return cell.querySelectorAll("p, ul, ol, pre, table, progress, input, select, textarea").length > 0;
}

export function useAppTables(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let frame = 0;
    const label = () => {
      frame = 0;
      for (const table of root.querySelectorAll<HTMLTableElement>("table:not(.admin-table)")) {
        table.classList.add("mc-table");
        const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
        for (const row of table.querySelectorAll("tbody tr")) {
          [...row.children].forEach((cell, index) => {
            const head = heads[index];
            if (head && cell.getAttribute("data-label") !== head) cell.setAttribute("data-label", head);
            const wide = isWide(cell);
            if (wide !== cell.hasAttribute("data-wide")) cell.toggleAttribute("data-wide", wide);
          });
        }
      }
    };
    label();
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(label);
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref]);
}
