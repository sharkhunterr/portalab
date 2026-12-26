import { type FormEvent, useState } from "react";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import type { Choice } from "./choices";

type Scalar = string | number;

/** Several of a few (issue 478): one box each, saved as it is ticked. A value the list does not know (an
 * extension's) is shown too, and kept. */
export function MultiField({
  id,
  label,
  options,
  value,
  busy,
  onSave,
}: {
  id: string;
  label: string;
  options: Choice[];
  value: Scalar[];
  busy: boolean;
  onSave: (value: Scalar[]) => void;
}) {
  const known = new Set(options.map((option) => String(option.value)));
  const all = [
    ...options,
    ...value.filter((v) => !known.has(String(v))).map((v) => ({ value: v, label: String(v) })),
  ];
  const picked = new Set(value.map(String));
  return (
    <fieldset className="setting-multi" id={id} disabled={busy}>
      <legend className="visually-hidden">{label}</legend>
      {all.map((option) => {
        const key = String(option.value);
        return (
          <label key={key} className="setting-multi__choice">
            <input
              type="checkbox"
              checked={picked.has(key)}
              onChange={(event) =>
                onSave(
                  all
                    .filter((o) => (o === option ? event.target.checked : picked.has(String(o.value))))
                    .map((o) => o.value),
                )
              }
            />
            {option.label}
          </label>
        );
      })}
    </fieldset>
  );
}

/** As many values as one wants (issue 669), each with its « remove », and one more to add. */
export function ListField({
  id,
  label,
  numbers,
  ordered = false,
  value,
  busy,
  onSave,
}: {
  id: string;
  label: string;
  numbers: boolean;
  /** the first one wins: each may be moved before the others */
  ordered?: boolean;
  value: Scalar[];
  busy: boolean;
  onSave: (value: Scalar[]) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const next: Scalar = numbers ? Number(draft) : draft.trim();
  const ready = draft.trim() !== "" && !(numbers && Number.isNaN(next)) && !value.includes(next);
  return (
    <div className="setting-list">
      {value.length ? (
        <ul className="setting-list__values" aria-label={label}>
          {value.map((entry, index) => (
            <li key={String(entry)}>
              <span>{ordered ? `${index + 1}. ${entry}` : String(entry)}</span>
              {ordered && index > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t("admin:config.moveFirst", { value: String(entry) })}
                  title={t("admin:config.moveFirst", { value: String(entry) })}
                  onClick={() => onSave([entry, ...value.filter((v) => v !== entry)])}
                >
                  <Icon name="arrow-up" size={12} />
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy}
                aria-label={t("admin:config.removeValue", { value: String(entry) })}
                onClick={() => onSave(value.filter((v) => v !== entry))}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="setting-edit"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (!ready) return;
          onSave([...value, next]);
          setDraft("");
        }}
      >
        <input
          id={id}
          className="setting-input"
          type={numbers ? "number" : "text"}
          autoComplete="off"
          placeholder={t(value.length ? "admin:config.addValue" : "admin:config.emptyListAdd")}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        {ready ? (
          <Button type="submit" variant="secondary" disabled={busy}>
            <Icon name="plus" size={14} />
            {t("admin:config.add")}
          </Button>
        ) : null}
      </form>
    </div>
  );
}

type Flat = Record<string, string | number | boolean>;

/** A few named values (a password's lengths, the funding's rules): their names, from the default — or
 * ``null`` for what has another shape. */
export function objectShape(value: unknown): Flat | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  return entries.length && entries.every(([, v]) => ["string", "number", "boolean"].includes(typeof v))
    ? (value as Flat)
    : null;
}

export function ObjectField({
  id,
  value,
  nameOf,
  choiceOf,
  busy,
  onSave,
  onEdit,
}: {
  id: string;
  value: Flat;
  nameOf: (name: string) => string;
  choiceOf: (value: unknown) => string;
  busy: boolean;
  onSave: (value: Flat) => void;
  onEdit: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Record<string, string | boolean>>({});
  const read = (name: string) => draft[name] ?? value[name];
  const next = Object.fromEntries(
    Object.entries(value).map(([name, before]) => {
      const now = read(name);
      return [name, typeof before === "number" ? Number(now) : (now as string | boolean)];
    }),
  ) as Flat;
  const dirty = Object.entries(next).some(([name, now]) => now !== value[name]);
  const edit = (name: string, now: string | boolean) => {
    setDraft({ ...draft, [name]: now });
    onEdit();
  };
  return (
    <form
      className="setting-object"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (dirty) onSave(next);
      }}
    >
      {Object.entries(value).map(([name, before], index) => (
        <span key={name} className="setting-object__field">
          <label htmlFor={index === 0 ? id : `${id}-${name}`}>{nameOf(name)}</label>
          {typeof before === "boolean" ? (
            <input
              id={index === 0 ? id : `${id}-${name}`}
              type="checkbox"
              checked={Boolean(read(name))}
              onChange={(event) => edit(name, event.target.checked)}
            />
          ) : (
            <input
              id={index === 0 ? id : `${id}-${name}`}
              className="setting-input"
              type={typeof before === "number" ? "number" : "text"}
              step="any"
              title={typeof before === "string" ? choiceOf(before) : undefined}
              value={String(read(name))}
              onChange={(event) => edit(name, event.target.value)}
            />
          )}
        </span>
      ))}
      {dirty ? (
        <Button type="submit" disabled={busy}>
          <Icon name="check" size={14} />
          {t("admin:config.save")}
        </Button>
      ) : null}
    </form>
  );
}
