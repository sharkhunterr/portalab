import type { MediaCard } from "../../media/api";
import { useTasteList } from "../../media/taste/api";
import { CardView, type Category, Track } from "../shared";
import { useApp } from "./ui";

/**
 * My own lists on the media tab: what I kept « for later » and my favourites — of the kind chosen above
 * (« All », films, series…), as a row of posters like the others.
 */
export function TasteRail({
  verdict,
  title,
  category,
}: {
  verdict: "later" | "like";
  title: string;
  category: Category;
}) {
  const { open, peek } = useApp();
  const all = (useTasteList(verdict).data ?? []) as unknown as MediaCard[];
  const items = category === "home" ? all : all.filter((card) => card.kind === category);
  if (!items.length) return null;
  return (
    <Track title={title}>
      {items.slice(0, 20).map((card) => (
        <CardView
          key={card.id}
          card={card}
          variant="app"
          onFocus={() => {}}
          onOpen={(c, el) => open(c, el)}
          onPeek={(c) => peek(c)}
        />
      ))}
    </Track>
  );
}
