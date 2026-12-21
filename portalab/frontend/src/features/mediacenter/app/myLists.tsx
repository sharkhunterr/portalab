import type { MediaCard } from "../../media/api";
import { useTasteList } from "../../media/taste/api";
import { CardView, Track } from "../shared";
import { useApp } from "./ui";

/**
 * My own lists on the media tab: what I kept « for later » and my favourites — of the kinds ticked above
 * (issue 659: films and series together…), as a row of posters like the others.
 */
export function TasteRail({
  verdict,
  title,
  kinds,
}: {
  verdict: "later" | "like";
  title: string;
  /** issue 659: the kinds ticked, none for all of them */
  kinds?: string[] | undefined;
}) {
  const { open, peek } = useApp();
  const all = (useTasteList(verdict).data ?? []) as unknown as MediaCard[];
  const items = kinds ? all.filter((card) => kinds.includes(card.kind)) : all;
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
