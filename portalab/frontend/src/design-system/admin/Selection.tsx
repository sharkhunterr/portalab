import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { useT } from "../../i18n/hooks/useT";
import { Button } from "../components/Button";
import { CheckboxField, TextAreaField } from "../components/Field";
import { Icon } from "../components/Icon";
import { Dialog, DialogActions } from "../components/Overlays";

/**
 * Issue 601: one way, across the portal, to act on several items of a list at once —
 *
 * * ``useSelection``: the ticked rows of a list (a row no longer shown is no longer ticked);
 * * ``AdminTable``'s ``selection``: a box on each row and one in the header (all / none / some);
 * * ``BulkBar``: the ticked items' actions — each button says to how many of them it applies, runs them one
 *   after the other through each item's own route (its rights, its audit line), keeps what failed ticked,
 *   and says what was done; a destructive action asks once for the whole selection;
 * * ``LayoutSwitch`` / ``useLayoutPreference``: cards or a compact list, remembered per browser.
 */

export interface Selection<T> {
  ticked: ReadonlySet<string>;
  /** The ticked rows among those shown, in their order. */
  chosen: T[];
  all: boolean;
  some: boolean;
  isTicked: (row: T) => boolean;
  toggle: (row: T, on: boolean) => void;
  setAll: (on: boolean) => void;
  keep: (keys: readonly string[]) => void;
  clear: () => void;
  key: (row: T) => string;
}

export function useSelection<T>(rows: readonly T[], key: (row: T) => string): Selection<T> {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const chosen = useMemo(() => rows.filter((row) => ticked.has(key(row))), [rows, ticked, key]);
  return {
    ticked,
    chosen,
    all: rows.length > 0 && chosen.length === rows.length,
    some: chosen.length > 0 && chosen.length < rows.length,
    isTicked: (row) => ticked.has(key(row)),
    toggle: (row, on) =>
      setTicked((current) => {
        const next = new Set(current);
        if (on) next.add(key(row));
        else next.delete(key(row));
        return next;
      }),
    setAll: (on) => setTicked(on ? new Set(rows.map(key)) : new Set()),
    keep: (keys) => setTicked(new Set(keys)),
    clear: () => setTicked(new Set()),
    key,
  };
}

export interface BulkAction<T> {
  key: string;
  label: string;
  icon?: string | undefined;
  /** Which ticked items it applies to (all of them when omitted). */
  applies?: ((row: T) => boolean) | undefined;
  /** One item's part, through its own route (``reason``: what the confirmation asked, when it asks;
   * ``option``: whether its box was ticked). */
  run: (row: T, reason?: string, option?: boolean) => Promise<unknown>;
  /** Asked once for the whole selection before anything is done. */
  confirm?:
    | {
        title: (count: number) => string;
        description: string;
        action: string;
        /** ``danger`` (default) for what cannot be undone, ``primary`` for a decision (approve, release). */
        tone?: "danger" | "primary" | undefined;
        /** One reason for the whole selection (a refusal, a decision), given to each item's route. */
        reason?:
          | {
              label: string;
              hint?: string | undefined;
              required?: boolean;
              minLength?: number | undefined;
              maxLength?: number;
            }
          | undefined;
        /** A box to tick for the whole selection (« delete its letter too »), shown when some ticked item
         * concerns it; unticked by default. */
        option?:
          | {
              label: string;
              hint?: string | undefined;
              shown?: ((rows: T[]) => boolean) | undefined;
            }
          | undefined;
      }
    | undefined;
  /** What the result line says; « <label> : n éléments » when omitted. */
  done?: ((count: number) => string) | undefined;
}

interface Outcome {
  action: string;
  done: number;
  failed: number;
}

export function BulkBar<T>({
  selection,
  actions,
  onSettled,
  hint,
  extra,
}: {
  selection: Selection<T>;
  actions: BulkAction<T>[];
  /** After a run (refresh the list). */
  onSettled?: (() => unknown) | undefined;
  /** What the bar says while nothing is ticked. */
  hint?: string | undefined;
  /** A page's own action for the ticked items (a form in a dialog), at the end of the strip. */
  extra?: ReactNode | undefined;
}) {
  const t = useT();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [option, setOption] = useState(false);
  const chosen = selection.chosen;
  const run = useMutation({
    mutationFn: async ({
      action,
      why,
      ticked,
    }: {
      action: BulkAction<T>;
      why?: string | undefined;
      ticked?: boolean | undefined;
    }): Promise<Outcome & { left: string[] }> => {
      const left: string[] = [];
      let done = 0;
      for (const row of chosen.filter((r) => action.applies?.(r) ?? true)) {
        try {
          await action.run(row, why, ticked);
          done += 1;
        } catch {
          left.push(selection.key(row));
        }
      }
      return { action: action.key, done, failed: left.length, left };
    },
    onSuccess: (outcome) => {
      setConfirming(null);
      setReason("");
      setOption(false);
      selection.keep(outcome.left); // what failed stays ticked, to try again
    },
    onSettled: () => onSettled?.(),
  });
  const outcome = run.data;
  const doneAction = outcome ? actions.find((a) => a.key === outcome.action) : undefined;
  const result =
    outcome && doneAction && !run.isPending
      ? [
          doneAction.done
            ? doneAction.done(outcome.done)
            : t("core:bulk.done", { action: doneAction.label, count: outcome.done }),
          outcome.failed ? t("core:bulk.failed", { count: outcome.failed }) : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  return (
    <div className="bulk-bar" data-active={chosen.length > 0 || undefined}>
      <div className="bulk-bar__count">
        <span aria-live="polite">
          {chosen.length ? t("core:bulk.selected", { count: chosen.length }) : (hint ?? t("core:bulk.none"))}
        </span>
        {chosen.length ? (
          // beside the count, so the actions keep their line
          <button
            type="button"
            className="bulk-bar__clear"
            onClick={selection.clear}
            disabled={run.isPending}
            title={t("core:bulk.clear")}
          >
            <Icon name="close" size={14} />
            <span className="visually-hidden">{t("core:bulk.clear")}</span>
          </button>
        ) : null}
      </div>
      {chosen.length ? (
        <div className="bulk-bar__actions">
          {actions.map((action) => {
            const count = chosen.filter((r) => action.applies?.(r) ?? true).length;
            const button = (
              <Button
                variant="ghost"
                disabled={count === 0 || run.isPending}
                onClick={action.confirm ? undefined : () => run.mutate({ action })}
              >
                {action.icon ? <Icon name={action.icon} size={16} /> : null}
                {action.label} · {count}
              </Button>
            );
            if (!action.confirm) return <span key={action.key}>{button}</span>;
            return (
              <Dialog
                key={action.key}
                open={confirming === action.key}
                onOpenChange={(open) => {
                  setConfirming(open ? action.key : null);
                  if (!open) {
                    setReason("");
                    setOption(false);
                  }
                }}
                trigger={button}
                title={action.confirm.title(count)}
                description={action.confirm.description}
                closeLabel={t("core:cancel")}
              >
                {action.confirm.reason ? (
                  <TextAreaField
                    label={action.confirm.reason.label}
                    hint={action.confirm.reason.hint}
                    value={reason}
                    maxLength={action.confirm.reason.maxLength}
                    minLength={action.confirm.reason.minLength}
                    required={action.confirm.reason.required}
                    rows={3}
                    onChange={(event) => setReason(event.target.value)}
                  />
                ) : null}
                {action.confirm.option &&
                (action.confirm.option.shown?.(chosen.filter((r) => action.applies?.(r) ?? true)) ?? true) ? (
                  <CheckboxField
                    label={action.confirm.option.label}
                    hint={action.confirm.option.hint}
                    checked={option}
                    onChange={(event) => setOption(event.target.checked)}
                  />
                ) : null}
                <DialogActions>
                  <Button
                    variant={action.confirm.tone === "primary" ? "primary" : "danger"}
                    disabled={
                      run.isPending ||
                      Boolean(action.confirm.reason?.required && !reason.trim()) ||
                      Boolean(reason.trim() && reason.trim().length < (action.confirm.reason?.minLength ?? 0))
                    }
                    onClick={() => run.mutate({ action, why: reason.trim() || undefined, ticked: option })}
                  >
                    {action.confirm.action}
                  </Button>
                </DialogActions>
              </Dialog>
            );
          })}
          {extra}
        </div>
      ) : null}
      <p className="bulk-bar__result" role="status">
        {result}
      </p>
    </div>
  );
}

export const LAYOUTS = ["cards", "list"] as const;
export type Layout = (typeof LAYOUTS)[number];

/** Cards or a compact list — kept per browser, under ``portalab.<key>.layout``. */
export function useLayoutPreference(
  key: string,
  initial: Layout = "cards",
): [Layout, (next: Layout) => void] {
  const storageKey = `portalab.${key}.layout`;
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return saved === "list" || saved === "cards" ? saved : initial;
    } catch {
      return initial;
    }
  });
  const choose = (next: Layout) => {
    setLayout(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // private browsing: the choice lasts the visit
    }
  };
  return [layout, choose];
}

export function LayoutSwitch({ value, onChange }: { value: Layout; onChange: (next: Layout) => void }) {
  const t = useT();
  return (
    <fieldset className="ds-subnav layout-switch" aria-label={t("core:layout.label")}>
      {LAYOUTS.map((key) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          <Icon name={key === "list" ? "list" : "apps"} size={16} />
          {t(`core:layout.${key}`)}
        </button>
      ))}
    </fieldset>
  );
}
