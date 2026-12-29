import { useRef } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import { chooseProfile } from "../../household/api";
import { useTrailerChoice } from "../app/trailer";
import { CATEGORIES } from "../shared";
import { useSpatialNav } from "../spatial";
import { useTvKinds } from "./kinds";
import { useReveal, useTvBack, useTvPlace } from "./nav";

/** Issue 672 — the TV's own settings, the member's: the kinds it shows (books hidden at first), the trailers
 *  behind the titles, who is watching. */
export function TvSettings() {
  const t = useT();
  const navigate = useNavigate();
  const root = useRef<HTMLDivElement>(null);
  const kinds = useTvKinds();
  const trailers = useTrailerChoice("movie");
  const household = (useMe().data?.household_profiles ?? 0) > 0;
  const reveal = useReveal(root, 0.15);
  useSpatialNav(root, { enabled: true, onBack: useTvBack(), reveal });
  useTvPlace(root, "[data-nav]", reveal);
  return (
    <div ref={root} className="mc tv-page tv-set" data-variant="tv">
      <h1 className="tv-page__title">{t("media:center.tv.settings")}</h1>
      <section className="tv-set__group" data-block data-row="kinds" aria-labelledby="tv-set-kinds">
        <h2 id="tv-set-kinds">{t("media:center.tv.kinds")}</h2>
        <p className="mc-muted">{t("media:center.tv.kindsHint")}</p>
        {kinds.every.map((kind) => {
          const on = kinds.kinds.includes(kind);
          return (
            <Toggle
              key={kind}
              id={kind}
              icon={CATEGORIES.find((c) => c.key === kind)?.icon ?? "film"}
              label={t(`media:center.tab.${kind}`)}
              on={on}
              // the last one stays: a television showing nothing says nothing
              disabled={on && kinds.kinds.length === 1}
              onChange={(next) => kinds.set(kind, next)}
            />
          );
        })}
      </section>
      <section className="tv-set__group" data-block data-row="titles" aria-labelledby="tv-set-titles">
        <h2 id="tv-set-titles">{t("media:center.tv.titles")}</h2>
        <Toggle
          id="trailers"
          icon="film"
          label={t("media:center.title.trailerSwitch")}
          hint={t("media:center.tv.trailersHint")}
          on={trailers.on}
          onChange={trailers.set}
        />
      </section>
      <section className="tv-set__group" data-block data-row="account" aria-labelledby="tv-set-account">
        <h2 id="tv-set-account">{t("media:center.me.account")}</h2>
        {household ? (
          <button type="button" data-nav className="tv-set__item" onClick={() => chooseProfile()}>
            <Icon name="switch-account" size={24} />
            <span>{t("media:center.me.switch")}</span>
          </button>
        ) : null}
        <button type="button" data-nav className="tv-set__item" onClick={() => navigate("/")}>
          <Icon name="logout" size={24} />
          <span>{t("media:center.me.portal")}</span>
        </button>
      </section>
    </div>
  );
}

function Toggle({
  id,
  icon,
  label,
  hint,
  on,
  disabled = false,
  onChange,
}: {
  id: string;
  icon: string;
  label: string;
  hint?: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      data-nav
      data-id={id}
      className="tv-set__item"
      onClick={() => {
        if (!disabled) onChange(!on);
      }}
    >
      <Icon name={icon} size={24} />
      <span>
        {label}
        {hint ? <small>{hint}</small> : null}
      </span>
      <span className="tv-set__switch" aria-hidden="true" />
    </button>
  );
}
