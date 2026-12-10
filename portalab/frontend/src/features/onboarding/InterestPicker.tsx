import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { Icon } from "../../design-system/components/Icon";
import { useT } from "../../i18n/hooks/useT";
import { SettingsCard } from "../account/SettingsKit";
import { INTERESTS, useInterests } from "./interests";
import "./onboarding.css";

/** The interests each kind of work in the catalog speaks for (reading libraries keep magazines, manga and
 *  comics among their books). */
const KIND_INTERESTS: Record<string, string[]> = {
  movie: ["movies"],
  series: ["series"],
  book: ["books", "magazines", "manga", "comics"],
  magazine: ["magazines"],
  manga: ["manga"],
  comic: ["comics"],
  audiobook: ["audiobooks"],
  game: ["retro_games"],
};

/** What the services the administrator connected bring: the interests ticked until the member chooses. */
export function interestsFor(kinds: readonly string[]): string[] {
  const wanted = new Set(kinds.flatMap((kind) => KIND_INTERESTS[kind] ?? []));
  return INTERESTS.filter((interest) => wanted.has(interest.key)).map((interest) => interest.key);
}

function useCatalogKinds() {
  return useQuery({
    queryKey: ["media", "kinds"],
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.GET("/api/v1/media/kinds")).data?.kinds ?? [],
  });
}

const known = (key: string) => INTERESTS.some((interest) => interest.key === key);

/**
 * The member's interests being chosen: what they saved, else (nothing chosen yet) what the portal holds,
 * ticked until they change something.
 */
export function useInterestDraft() {
  const { chosen: saved, setChosen: save } = useInterests();
  const [chosen, setChosen] = useState<string[]>(() => saved.filter(known));
  const kinds = useCatalogKinds();
  const touched = useRef(saved.length > 0);
  useEffect(() => {
    if (!touched.current && kinds.data) setChosen(interestsFor(kinds.data));
  }, [kinds.data]);
  const toggle = (key: string) => {
    touched.current = true;
    const next = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
    const ordered: string[] = INTERESTS.map((i) => i.key).filter((k) => next.includes(k));
    setChosen(ordered);
    return ordered;
  };
  const keep = (value: string[] = chosen) => {
    if (value.join() !== saved.join()) save(value);
  };
  return { chosen, toggle, keep, changed: chosen.join() !== saved.join() };
}

/** The interests as ticked chips; the last one ticked stays (nothing ticked would mean everything). */
export function InterestChips({
  label,
  chosen,
  onToggle,
}: {
  label: string;
  chosen: readonly string[];
  onToggle: (key: string) => void;
}) {
  const t = useT();
  return (
    <fieldset className="onboarding-chips">
      <legend className="visually-hidden">{label}</legend>
      {INTERESTS.map((interest) => {
        const on = chosen.includes(interest.key);
        const last = on && chosen.length === 1;
        return (
          <label key={interest.key} className="onboarding-chip" data-on={on || undefined}>
            <input type="checkbox" checked={on} disabled={last} onChange={() => onToggle(interest.key)} />
            <Icon name={interest.icon} size={18} />
            <span>{t(`onboarding:interests.${interest.key}`)}</span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** « What I'm here for » in the settings: each change is kept at once. */
export function InterestsCard() {
  const t = useT();
  const draft = useInterestDraft();
  return (
    <SettingsCard icon="heart" title={t("onboarding:interests.title")} hint={t("onboarding:interests.hint")}>
      <InterestChips
        label={t("onboarding:interests.title")}
        chosen={draft.chosen}
        onToggle={(key) => draft.keep(draft.toggle(key))}
      />
    </SettingsCard>
  );
}
