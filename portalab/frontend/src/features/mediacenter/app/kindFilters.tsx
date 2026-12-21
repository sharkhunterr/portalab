import { useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useShellPreference } from "../../../shell/preferences";
import { CATEGORIES, useCategories } from "../shared";
import { BottomSheet } from "./ui";

/**
 * Issue 659: the media tab's kinds as filters one ticks — films and series together, films alone… — led by a
 * button that sets them up: which kinds show as chips, which are ticked when the app opens, whether « All »
 * shows. Saved on the member's account (``shell.app.mediaFilters``), so it follows them on every device. What
 * is kept is what was taken away (the kinds hidden, the kinds not ticked): a kind the member comes for later
 * shows and is ticked without asking. A kind hidden but ticked is always in; hidden and not ticked, never.
 */
const KEY = "shell.app.mediaFilters";

interface Stored {
  hidden: string[];
  unticked: string[];
  all: boolean;
}

export interface KindSetup {
  /** every kind the member came for */
  kinds: string[];
  /** those shown as chips */
  shown: string[];
  /** those ticked when the app opens (never none: all of them then) */
  defaults: string[];
  /** « All » shows before the chips */
  all: boolean;
  stored: Stored;
  save: (next: Stored) => void;
}

function read(value: unknown): Stored {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((k): k is string => typeof k === "string") : []);
  return {
    hidden: list(raw.hidden),
    unticked: list(raw.unticked),
    all: typeof raw.all === "boolean" ? raw.all : true,
  };
}

export function useKindSetup(): KindSetup {
  const kinds = useCategories()
    .map((c) => c.key as string)
    .filter((k) => k !== "home");
  const [value, setValue] = useShellPreference<unknown>(KEY, null);
  const stored = read(value);
  const ticked = kinds.filter((k) => !stored.unticked.includes(k));
  return {
    kinds,
    shown: kinds.filter((k) => !stored.hidden.includes(k)),
    defaults: ticked.length ? ticked : kinds,
    all: stored.all,
    stored,
    save: (next) => setValue(next),
  };
}

/** The kinds ticked now: those picked on this visit, else the member's defaults (never none). */
export function ticked(picked: string[] | null, setup: KindSetup): string[] {
  const now = (picked ?? setup.defaults).filter((k) => setup.kinds.includes(k));
  return now.length ? now : setup.defaults;
}

export function KindFilters({
  picked,
  onPick,
}: {
  picked: string[] | null;
  /** ``null``: back to the member's defaults */
  onPick: (next: string[] | null) => void;
}) {
  const t = useT();
  const setup = useKindSetup();
  const [editing, setEditing] = useState(false);
  const now = ticked(picked, setup);
  // « All »: every kind shown, and those hidden but always in
  const everything = [...new Set([...setup.shown, ...setup.defaults])];
  const always = setup.defaults.filter((k) => !setup.shown.includes(k));
  const allShown = setup.all && setup.shown.length > 1;
  // with « All » on, as before: only « All » is lit — a kind tapped then is that kind alone
  const whole = allShown && everything.every((k) => now.includes(k));
  const toggle = (kind: string) => {
    if (whole) return onPick([kind, ...always]);
    const next = now.includes(kind) ? now.filter((k) => k !== kind) : [...now, kind];
    // one kind shown stays ticked: an empty page says nothing
    if (next.some((k) => setup.shown.includes(k)) || !setup.shown.length) onPick(next);
  };
  return (
    <fieldset className="mc-chips mc-kindbar">
      <legend className="mc-sr">{t("media:center.sections")}</legend>
      <button
        type="button"
        className="mc-chip mc-kindbar__setup"
        aria-label={t("media:center.kinds.setup")}
        aria-haspopup="dialog"
        onClick={() => setEditing(true)}
      >
        <Icon name="sliders" size={16} />
      </button>
      {allShown ? (
        <button type="button" className="mc-chip" aria-pressed={whole} onClick={() => onPick(everything)}>
          {t("media:center.chip.all")}
        </button>
      ) : null}
      {setup.shown.map((kind) => (
        <button
          key={kind}
          type="button"
          className="mc-chip"
          aria-pressed={!whole && now.includes(kind)}
          onClick={() => toggle(kind)}
        >
          {t(`media:center.tab.${kind}`)}
        </button>
      ))}
      {editing ? (
        <KindSetupSheet setup={setup} onClose={() => setEditing(false)} onSaved={() => onPick(null)} />
      ) : null}
    </fieldset>
  );
}

function KindSetupSheet({
  setup,
  onClose,
  onSaved,
}: {
  setup: KindSetup;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const { stored } = setup;
  // what is ticked by default changed (or all is reset): it applies at once; showing a kind or not keeps the
  // kinds ticked on this visit
  const save = (next: Stored, reset = false) => {
    setup.save(next);
    if (reset || next.unticked.join() !== stored.unticked.join()) onSaved();
  };
  const flip = (list: string[], kind: string, on: boolean) =>
    on ? list.filter((k) => k !== kind) : [...new Set([...list, kind])];
  const tickedCount = setup.kinds.filter((k) => !stored.unticked.includes(k)).length;
  return (
    <BottomSheet
      label={t("media:center.kinds.title")}
      title={t("media:center.kinds.title")}
      onClose={onClose}
      footer={
        <div className="mc-bsheet__buttons" data-even>
          <button
            type="button"
            className="mc-button"
            onClick={() => save({ hidden: [], unticked: [], all: true }, true)}
          >
            <Icon name="sync" size={18} />
            {t("media:center.kinds.reset")}
          </button>
          <button type="button" className="mc-button mc-button--primary" onClick={onClose}>
            <Icon name="check" size={18} />
            {t("media:center.kinds.done")}
          </button>
        </div>
      }
    >
      <p className="mc-muted mc-kindset__hint">{t("media:center.kinds.hint")}</p>
      <table className="mc-kindset">
        <caption className="mc-sr">{t("media:center.kinds.title")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("media:center.kinds.kind")}</th>
            <th scope="col">{t("media:center.kinds.show")}</th>
            <th scope="col">{t("media:center.kinds.tick")}</th>
          </tr>
        </thead>
        <tbody>
          {setup.kinds.map((kind) => {
            const label = t(`media:center.tab.${kind}`);
            const shown = !stored.hidden.includes(kind);
            const on = !stored.unticked.includes(kind);
            return (
              <tr key={kind}>
                <th scope="row">
                  <span className="mc-kindset__kind">
                    <Icon name={CATEGORIES.find((c) => c.key === kind)?.icon ?? "film"} size={18} />
                    {label}
                  </span>
                </th>
                <td className="mc-switch mc-kindset__switch">
                  <input
                    type="checkbox"
                    aria-label={t("media:center.kinds.showOne", { kind: label })}
                    checked={shown}
                    onChange={(event) =>
                      save({ ...stored, hidden: flip(stored.hidden, kind, event.target.checked) })
                    }
                  />
                </td>
                <td className="mc-switch mc-kindset__switch">
                  <input
                    type="checkbox"
                    aria-label={t("media:center.kinds.tickOne", { kind: label })}
                    checked={on}
                    // one kind at least is ticked when the app opens
                    disabled={on && tickedCount === 1}
                    onChange={(event) =>
                      save({ ...stored, unticked: flip(stored.unticked, kind, event.target.checked) })
                    }
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <label className="mc-switch">
        <span>
          <strong>{t("media:center.kinds.all")}</strong>
          <small>{t("media:center.kinds.allHint")}</small>
        </span>
        <input
          type="checkbox"
          checked={stored.all}
          onChange={(event) => save({ ...stored, all: event.target.checked })}
        />
      </label>
    </BottomSheet>
  );
}
