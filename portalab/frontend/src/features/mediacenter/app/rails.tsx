import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import type { MediaCard } from "../../media/api";
import { CardView } from "../shared";
import type { ChartKind } from "./charts";
import { useApp } from "./ui";

/**
 * « Discover »'s rails made for me (issue 629): what I follow (a person, a title's saga, a genre), the sagas I
 * started, a console's best games, the genre of the moment and what is popular here, and — lower — what to see
 * again. The server picks them and their order, others a few hours later; each only with enough titles I have
 * not seen yet.
 */

export type RailSlot = "top" | "middle" | "bottom";

export interface DiscoverRail {
  key: string;
  type: "person" | "title" | "genre" | "saga" | "platform" | "hot" | "server" | "rewatch" | string;
  name: string | null;
  slot: RailSlot | string;
  items: MediaCard[];
}

/** My rails for one kind of works (or all of them) — kept as long as the server keeps them the same. */
export function useDiscoverRails(kind: ChartKind) {
  return useQuery({
    queryKey: ["media", "discover", "rails", kind],
    staleTime: 10 * 60_000,
    queryFn: async () =>
      ((
        await api.GET("/api/v1/me/media/discover/rails", {
          params: { query: { kind } },
        })
      ).data?.items ?? []) as unknown as DiscoverRail[],
  });
}

/** A rail's name and what it is (« Because you follow Christopher Nolan », « The genre of the moment »). */
function told(rail: DiscoverRail, t: ReturnType<typeof useT>): { title: string; hint: string | null } {
  const name = rail.name ?? "";
  switch (rail.type) {
    case "person":
    case "title":
    case "genre":
      return { title: t("media:center.discover.rail.followed", { name }), hint: null };
    case "saga":
      return {
        title: t("media:center.discover.rail.saga", { name }),
        hint: t("media:center.discover.rail.sagaHint"),
      };
    case "platform":
      return {
        title: t("media:center.discover.rail.platform", { name }),
        hint: t("media:center.discover.rail.platformHint"),
      };
    case "hot":
      return {
        title: t("media:center.discover.rail.hot", { genre: t(`media:center.discover.genre.${name}`) }),
        hint: t("media:center.discover.rail.hotHint"),
      };
    case "server":
      return {
        title: t("media:center.discover.rail.server"),
        hint: t("media:center.discover.rail.serverHint"),
      };
    case "rewatch":
      return {
        title: t("media:center.discover.rail.rewatch"),
        hint: t("media:center.discover.rail.rewatchHint"),
      };
    default:
      return { title: name, hint: null };
  }
}

/** The rails of one part of the page. */
export function DiscoverRails({
  rails,
  slot,
  kind,
}: {
  rails: DiscoverRail[];
  slot: RailSlot;
  kind: ChartKind;
}) {
  return (
    <>
      {rails
        .filter((rail) => rail.slot === slot && rail.items.length)
        .map((rail) => (
          <Rail key={rail.key} rail={rail} kind={kind} />
        ))}
    </>
  );
}

function Rail({ rail, kind }: { rail: DiscoverRail; kind: ChartKind }) {
  const t = useT();
  const navigate = useNavigate();
  const { open, peek } = useApp();
  const { title, hint } = told(rail, t);
  // the genre of the moment: the whole of it in the library
  const whole =
    rail.type === "hot" && rail.name
      ? `/app/library?${new URLSearchParams({ genre: rail.name, ...(kind === "all" ? {} : { kind }) })}`
      : null;
  return (
    <section className="mc-row mc-chart" aria-label={title} data-rail={rail.type}>
      <header className="mc-chart__head">
        <div className="mc-row__head">
          <h2 className="mc-row__title">{title}</h2>
          {whole ? (
            <button
              type="button"
              className="mc-link mc-row__more"
              aria-label={`${t("media:center.today.all")} — ${title}`}
              onClick={() => navigate(whole, { viewTransition: true })}
            >
              {t("media:center.today.all")}
              <Icon name="chevron-right" size={16} />
            </button>
          ) : null}
        </div>
        {hint ? <p className="mc-chart__hint">{hint}</p> : null}
      </header>
      <div className="mc-row__track">
        {rail.items.map((card) => (
          <CardView
            key={card.id}
            card={card}
            variant="app"
            onFocus={() => {}}
            onOpen={(c, el) => open(c, el)}
            onPeek={(c) => peek(c)}
          />
        ))}
      </div>
    </section>
  );
}
