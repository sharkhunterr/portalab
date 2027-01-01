import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { AdminEmpty } from "../../../design-system/admin/AdminKit";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import type { PlayMap } from "./api";
import { around, type Box, named, onMap, type Placed, placeKey, whole, within } from "./geometry";
import "./connections.css";

interface Outlines {
  countries: Record<string, { d: string; name: string }>;
  rest: string;
}

const LISTED = 6;
const SMALLEST = 9; // a dot's width, in pixels
const LARGEST = 30;

/**
 * Issue 682 — the world map of the connections: a dot per city, the larger the more was played there, drawn
 * close to where they are (or the whole world). One touched, here or in the list below, is told in words; the
 * list is the map for those who do not see it. ``members``: the administrators' map says who.
 */
export function PlacesMap({ data, label }: { data: PlayMap; label: string }) {
  const t = useT();
  const format = useFormat();
  const [outlines, setOutlines] = useState<Outlines | null>(null);
  const [wide, setWide] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    void import("../insights/world-map.json").then((module) => {
      if (live) setOutlines(module.default as unknown as Outlines);
    });
    return () => {
      live = false;
    };
  }, []);
  const placed = useMemo(() => onMap(data.places), [data.places]);
  const near = useMemo(() => around(placed), [placed]);
  if (!data.places.length && !data.home && !data.portal)
    return <AdminEmpty icon="globe" title={t("media:connections.map.none")} />;

  const box: Box = wide ? whole : near;
  const names = named(placed, box);
  const most = Math.max(1, ...data.places.map((p) => p.plays));
  const cityOf = (place: PlayMap["places"][number]) => place.city ?? place.country ?? "?";
  const countryOf = (place: PlayMap["places"][number]) =>
    place.code ? format.country(place.code) : (place.country ?? "");
  const plays = (count: number) => t("media:insights.plays", { count });
  const who = (place: PlayMap["places"][number]) =>
    (place.members ?? []).map((m) => m.member ?? t("media:connections.unlinked"));
  const pick = data.places.find((p) => placeKey(p) === chosen);
  const told = (place: PlayMap["places"][number]) =>
    [
      [...new Set([cityOf(place), countryOf(place)])].filter(Boolean).join(", "),
      plays(place.plays),
      t("media:connections.map.last", {
        when: format.relative((Date.parse(place.last_at) - Date.now()) / 1000),
      }),
      format.list(who(place).slice(0, 8)),
    ]
      .filter(Boolean)
      .join(" · ");
  const aside = [
    data.places.length
      ? t("media:connections.map.summary", { cities: data.places.length, countries: data.countries })
      : null,
    data.home ? t("media:connections.map.home", { count: data.home }) : null,
    data.portal ? t("media:connections.map.portal", { count: data.portal }) : null,
    data.unknown ? t("media:connections.map.unknown", { count: data.unknown }) : null,
  ].filter(Boolean);
  const size = (place: Placed) => SMALLEST + Math.sqrt(place.plays / most) * (LARGEST - SMALLEST);
  const listed = all ? data.places : data.places.slice(0, LISTED);

  return (
    <div className="places">
      {placed.length ? (
        <figure className="places__map" aria-label={label}>
          {outlines ? (
            <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true">
              <path d={outlines.rest} />
              {Object.entries(outlines.countries).map(([code, country]) => (
                <path
                  key={code}
                  d={country.d}
                  data-on={data.places.some((p) => p.code === code) || undefined}
                />
              ))}
            </svg>
          ) : null}
          {/* the largest first, so that a small one beside it can still be touched */}
          {placed.map((place) => {
            const key = placeKey(place);
            const at = within(place, box);
            if (at.left < 0 || at.left > 100 || at.top < 0 || at.top > 100) return null;
            const style = {
              left: `${at.left}%`,
              top: `${at.top}%`,
              "--dot": `${size(place)}px`,
            } as CSSProperties;
            return (
              <button
                key={key}
                type="button"
                className="places__dot"
                style={style}
                tabIndex={-1}
                aria-hidden="true"
                data-on={chosen === key || undefined}
                data-start={at.left > 75 || undefined}
                onPointerEnter={(event) => event.pointerType === "mouse" && setChosen(key)}
                onClick={() => setChosen(chosen === key ? null : key)}
              >
                {names.has(key) ? <span>{cityOf(place)}</span> : null}
              </button>
            );
          })}
          {near !== whole ? (
            <button type="button" className="places__zoom" onClick={() => setWide(!wide)}>
              <Icon name={wide ? "maximize" : "globe"} size={15} />
              {t(wide ? "media:connections.map.near" : "media:connections.map.world")}
            </button>
          ) : null}
        </figure>
      ) : null}
      <p className="places__told" aria-live="polite">
        {pick ? told(pick) : aside.join(" · ")}
      </p>
      {data.places.length ? (
        <ol className="places__list">
          {listed.map((place) => {
            const key = placeKey(place);
            const people = who(place);
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-pressed={chosen === key}
                  onClick={() => setChosen(chosen === key ? null : key)}
                >
                  <span className="places__name">
                    <strong>{cityOf(place)}</strong>
                    <small>
                      {[countryOf(place), ...people.slice(0, 2)].filter(Boolean).join(" · ")}
                      {people.length > 2 ? ` +${people.length - 2}` : ""}
                    </small>
                  </span>
                  <span className="places__count">{plays(place.plays)}</span>
                  <span className="places__bar" aria-hidden="true">
                    <span style={{ inlineSize: `${(place.plays / most) * 100}%` }} />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      ) : null}
      {data.places.length > LISTED ? (
        <button type="button" className="places__more" onClick={() => setAll(!all)} aria-expanded={all}>
          {t(all ? "media:connections.map.less" : "media:connections.map.all", {
            count: data.places.length,
          })}
        </button>
      ) : null}
    </div>
  );
}
