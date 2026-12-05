import { Icon } from "../../design-system/components/Icon";
import "./signin-picker.css";
import { AmbientLayer } from "../../design-system/themes/AmbientLayer";
import { useT } from "../../i18n/hooks/useT";

/**
 * Issue 545: the sign-in page's backgrounds to choose from — the wall of the library's posters, the neutral
 * background, the animated backgrounds the visual packs bring — and a live preview of the one chosen. The
 * administrator's picker offers them all; a member's, those they own.
 */
export const POSTERS = "posters";
export const NEUTRAL = "neutral";
/** The animated backgrounds the sign-in page cannot draw: nothing, a member's own weather. */
export const UNSHOWN = new Set(["none", "weather", "weathersky"]);

export interface SignInOption {
  key: string;
  locked?: boolean;
}

export function useSignInName() {
  const t = useT();
  return (key: string) => {
    if (key === POSTERS) return t("account:signInBackground.posters");
    if (key === NEUTRAL) return t("account:signInBackground.neutral");
    const named = t(`notifications:universe.ambients.${key}`);
    return named.endsWith(`.${key}`) ? key.replace(/[-_]/g, " ") : named;
  };
}

export function SignInBackgroundPicker({
  legend,
  options,
  value,
  onChoose,
  busy = false,
  extra,
}: {
  legend: string;
  options: SignInOption[];
  value: string;
  onChoose: (key: string) => void;
  busy?: boolean;
  /** A choice before the others (a member's « the portal's »), with its own label */
  extra?: { key: string; label: string; selected: boolean; onChoose: () => void };
}) {
  const t = useT();
  const name = useSignInName();
  const all: SignInOption[] = [{ key: POSTERS }, { key: NEUTRAL }, ...options];
  return (
    <div className="signin-picker">
      <fieldset className="signin-picker__list" disabled={busy}>
        <legend>{legend}</legend>
        {extra ? (
          <label className="signin-picker__option" data-selected={extra.selected || undefined}>
            <input
              type="radio"
              name="sign-in-background"
              checked={extra.selected}
              onChange={extra.onChoose}
            />
            <span className="signin-picker__swatch" data-kind="portal">
              <Icon name="home" size={16} />
            </span>
            <span>{extra.label}</span>
          </label>
        ) : null}
        {all.map((option) => {
          const selected = !extra?.selected && option.key === value;
          return (
            <label
              key={option.key}
              className="signin-picker__option"
              data-selected={selected || undefined}
              data-locked={option.locked || undefined}
            >
              <input
                type="radio"
                name="sign-in-background"
                checked={selected}
                disabled={option.locked}
                onChange={() => onChoose(option.key)}
              />
              <span
                className="signin-picker__swatch"
                data-kind={option.key === POSTERS || option.key === NEUTRAL ? option.key : "look"}
              >
                <Icon
                  name={option.key === POSTERS ? "film" : option.key === NEUTRAL ? "sparkles" : "image"}
                  size={16}
                />
              </span>
              <span>{name(option.key)}</span>
              {option.locked ? (
                <span className="signin-picker__lock" title={t("account:signInBackground.locked")}>
                  <Icon name="lock" size={14} />
                </span>
              ) : null}
            </label>
          );
        })}
      </fieldset>
      <SignInPreview choice={extra?.selected ? null : value} />
    </div>
  );
}

/** A small window of the sign-in page with the background chosen (a pack's drawn live; the posters'
 * and the neutral one sketched). */
export function SignInPreview({ choice }: { choice: string | null }) {
  const t = useT();
  return (
    <figure className="signin-preview" aria-label={t("account:signInBackground.preview")}>
      <div className="signin-preview__screen" data-kind={choice ?? "portal"}>
        {choice && choice !== POSTERS && choice !== NEUTRAL ? <AmbientLayer kind={choice} contained /> : null}
        {choice === POSTERS ? (
          <div className="signin-preview__posters">
            {Array.from({ length: 12 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed sketch
              <span key={i} />
            ))}
          </div>
        ) : null}
        <span className="signin-preview__card" />
      </div>
      <figcaption>{t("account:signInBackground.preview")}</figcaption>
    </figure>
  );
}
