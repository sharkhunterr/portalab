import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import "./pager.css";

/** The pages shown around the current one: the first, the last, its neighbours; « … » between. */
function around(page: number, pages: number): (number | null)[] {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const out: (number | null)[] = [];
  for (const n of wanted) {
    const last = out[out.length - 1];
    if (typeof last === "number" && n - last > 1) out.push(null);
    out.push(n);
  }
  return out;
}

/** Issue 382: the products a page at a time — fewer previews drawn at once than an ever longer list. */
export function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const t = useT();
  return (
    <nav className="vitrine-pager" aria-label={t("marketplace:vitrine.pages")}>
      <button
        type="button"
        className="vitrine-pager__step"
        disabled={page <= 1}
        aria-label={t("marketplace:vitrine.pagePrev")}
        onClick={() => onPage(page - 1)}
      >
        <Icon name="chevron-left" size={16} />
      </button>
      {around(page, pages).map((n, index) =>
        n === null ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a gap has no identity of its own
          <span key={`gap-${index}`} className="vitrine-pager__gap" aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            className="vitrine-pager__page"
            aria-current={n === page ? "page" : undefined}
            aria-label={t("marketplace:vitrine.pageNumber", { page: n })}
            onClick={() => onPage(n)}
          >
            {n}
          </button>
        ),
      )}
      <button
        type="button"
        className="vitrine-pager__step"
        disabled={page >= pages}
        aria-label={t("marketplace:vitrine.pageNext")}
        onClick={() => onPage(page + 1)}
      >
        <Icon name="chevron-right" size={16} />
      </button>
    </nav>
  );
}
