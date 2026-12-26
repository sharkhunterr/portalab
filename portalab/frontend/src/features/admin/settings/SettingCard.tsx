import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { useMeasures } from "../../media/insights/api";
import "../admin.css";
import "./settings.css";
import { useChoices } from "./choices";
import { ListField, MultiField, ObjectField, objectShape } from "./fields";
import { LONG_TEXTS, unitOf } from "./layout";
import { type SettingItem, useSettingText } from "./text";

export type { SettingItem };

interface PreviewResult {
  ok: boolean;
  diff: { key: string; before: unknown; after: unknown }[];
  warnings: string[];
  errors: { key: string; detail: string }[];
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** A value as it is read: « On », a choice's name, « 30 », « — » when there is none. */
function useDisplay() {
  const t = useT();
  const text = useSettingText();
  return (item: SettingItem, value: unknown): string => {
    const one = (v: unknown) => text.choice(item.key, v);
    if (value === null || value === undefined || value === "") return t("admin:config.unset");
    if (typeof value === "boolean") return value ? t("admin:config.on") : t("admin:config.off");
    if (Array.isArray(value))
      return !value.length
        ? t("admin:config.emptyList")
        : value.every((v) => typeof v !== "object")
          ? value.map(one).join(", ")
          : JSON.stringify(value);
    if (typeof value === "object") return JSON.stringify(value);
    return one(value);
  };
}

export function useApply(item: SettingItem) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const t = useT();
  const display = useDisplay();
  const mutation = useMutation({
    mutationFn: async (change: { value?: unknown; unset?: boolean }) => {
      const body = {
        changes: [
          {
            key: item.key,
            value: change.unset ? null : change.value,
            scope: "global" as const,
            scope_ref: "",
            unset: Boolean(change.unset),
          },
        ],
        reason: "",
      };
      const preview = (await api.POST("/api/v1/admin/config/validate", { body })).data as unknown as
        | PreviewResult
        | undefined;
      if (preview && !preview.ok) throw new Error(preview.errors[0]?.detail ?? t("admin:config.invalid"));
      await api.PUT("/api/v1/admin/config", { body });
      return preview;
    },
    onSuccess: (preview) => {
      const diff = preview?.diff[0];
      setMessage({
        ok: true,
        text:
          diff && !item.sensitive
            ? `${t("admin:config.applied")} (${display(item, diff.before)} → ${display(item, diff.after)})`
            : t("admin:config.applied"),
      });
      void queryClient.invalidateQueries({ queryKey: ["admin", "config"] });
    },
    onError: (error) =>
      setMessage({
        ok: false,
        text: error instanceof ApiError || error instanceof Error ? error.message : t("admin:config.failed"),
      }),
  });
  return { mutation, message, clear: () => setMessage(null) };
}

/**
 * One setting, edited in place with the control its type calls for: a switch, a list of choices, a number with
 * its unit, a text, a list of values, a few fields — JSON only for what has no other shape. Its title and
 * sentence are in the administrator's language, its technical key shows in the advanced mode only. A setting
 * changed says so, with the default and the way back to it.
 */
export function SettingCard({ item, advanced = false }: { item: SettingItem; advanced?: boolean }) {
  const t = useT();
  const text = useSettingText();
  const display = useDisplay();
  const fieldId = useId();
  const { mutation, message, clear } = useApply(item);
  const changed = item.source !== "default";
  const wide = !item.sensitive && (LONG_TEXTS.has(item.key) || Array.isArray(item.value) || objectLike(item));
  return (
    <li className="setting-card" data-changed={changed || undefined} data-wide={wide || undefined}>
      <div className="setting-card__text">
        <label htmlFor={fieldId} className="setting-card__label">
          {text.label(item)}
        </label>
        {text.hint(item) ? <span className="setting-card__hint">{text.hint(item)}</span> : null}
        {advanced ? <code className="setting-card__key">{item.key}</code> : null}
        {changed ? (
          <span className="setting-card__default">
            {item.sensitive ? (
              <span>{t("admin:config.sensitive")}</span>
            ) : item.default !== undefined ? (
              <span>{t("admin:config.defaultIs", { value: display(item, item.default) })}</span>
            ) : null}
            <button
              type="button"
              className="setting-card__reset"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate({ unset: true })}
              title={t("admin:config.resetHint")}
              aria-label={`${t("admin:config.reset")} — ${text.label(item)}`}
            >
              <Icon name="undo" size={12} />
              {t("admin:config.reset")}
            </button>
          </span>
        ) : null}
      </div>
      <div className="setting-card__control">
        <SettingControl
          item={item}
          id={fieldId}
          busy={mutation.isPending}
          onSave={(value) => mutation.mutate({ value })}
          onEdit={clear}
        />
      </div>
      {message ? (
        <p
          role={message.ok ? "status" : "alert"}
          className="setting-card__message"
          data-ok={message.ok || undefined}
        >
          {message.text}
        </p>
      ) : null}
    </li>
  );
}

function objectLike(item: SettingItem): boolean {
  return item.kind === "json" && item.value !== null && typeof item.value === "object";
}

interface ControlProps {
  item: SettingItem;
  id: string;
  busy: boolean;
  onSave: (value: unknown) => void;
  onEdit: () => void;
}

function SettingControl({ item, id, busy, onSave, onEdit }: ControlProps) {
  const t = useT();
  const text = useSettingText();
  const choices = useChoices(item);
  // what is typed starts again from the value once it is saved
  const saved = JSON.stringify(item.value ?? null);
  if (item.sensitive)
    return <TypedField key={saved} item={item} id={id} busy={busy} onSave={onSave} onEdit={onEdit} />;
  if (item.kind === "boolean")
    return (
      <span className="setting-switch">
        <input
          id={id}
          type="checkbox"
          role="switch"
          aria-checked={Boolean(item.value)}
          checked={Boolean(item.value)}
          disabled={busy}
          onChange={(event) => onSave(event.target.checked)}
        />
      </span>
    );
  if (choices && (item.kind === "multi" || item.kind === "list"))
    return (
      <MultiField
        id={id}
        label={text.label(item)}
        options={choices}
        value={Array.isArray(item.value) ? (item.value as Array<string | number>) : []}
        busy={busy}
        onSave={onSave}
      />
    );
  if (choices) {
    const value = item.value === null || item.value === undefined ? "" : String(item.value);
    const known = choices.some((choice) => String(choice.value) === value);
    return (
      <select
        id={id}
        className="setting-input"
        value={value}
        disabled={busy}
        onChange={(event) => {
          const picked = choices.find((choice) => String(choice.value) === event.target.value);
          onSave(picked ? picked.value : event.target.value || null);
        }}
      >
        {item.nullable ? <option value="">{t("admin:config.unset")}</option> : null}
        {!known && value ? <option value={value}>{value}</option> : null}
        {choices.map((choice) => (
          <option key={String(choice.value)} value={String(choice.value)}>
            {choice.label}
          </option>
        ))}
      </select>
    );
  }
  if (item.kind === "list")
    return (
      <ListField
        id={id}
        label={text.label(item)}
        numbers={item.items === "integer"}
        ordered={/fieldPriority|fallbackChain/.test(item.key)}
        value={Array.isArray(item.value) ? (item.value as Array<string | number>) : []}
        busy={busy}
        onSave={onSave}
      />
    );
  const shape = objectShape(item.default);
  if (item.kind === "json" && shape)
    return (
      <ObjectField
        key={saved}
        id={id}
        value={{ ...shape, ...objectShape(item.value) }}
        nameOf={(name) => text.field(item.key, name)}
        choiceOf={(value) => text.choice(item.key, value)}
        busy={busy}
        onSave={onSave}
        onEdit={onEdit}
      />
    );
  return <TypedField key={saved} item={item} id={id} busy={busy} onSave={onSave} onEdit={onEdit} />;
}

let zones: string[] | undefined;
function timeZones(): string[] {
  zones ??= ["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])];
  return zones;
}

/** What is typed, then saved: a number (its unit beside it), a text, a password, JSON. */
function TypedField({ item, id, busy, onSave, onEdit }: ControlProps) {
  const t = useT();
  const measures = useMeasures();
  const kind = item.kind ?? "json";
  const initial =
    item.sensitive || item.value === null || item.value === undefined
      ? ""
      : typeof item.value === "string"
        ? item.value
        : JSON.stringify(item.value, null, kind === "json" ? 2 : 0);
  const [raw, setRaw] = useState(initial);
  const numeric = !item.sensitive && (kind === "integer" || kind === "number");
  const json = !item.sensitive && kind === "json";
  const zone = !item.sensitive && /time_?zone$/i.test(item.key);
  const unit = numeric ? unitOf(item.key) : undefined;
  const empty = raw.trim() === "";
  const typed = () => {
    if (item.sensitive) return raw;
    if (empty && item.nullable) return null;
    if (numeric) return Number(raw);
    return json ? parse(raw) : raw;
  };
  const change = (value: string) => {
    setRaw(value);
    onEdit();
  };
  const ready = raw !== initial && !(numeric && empty && !item.nullable);
  return (
    <form
      className="setting-edit"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (ready) onSave(typed());
      }}
    >
      {json || LONG_TEXTS.has(item.key) ? (
        <textarea
          id={id}
          className={json ? "setting-input setting-input--json" : "setting-input"}
          rows={Math.min(10, Math.max(3, raw.split("\n").length))}
          value={raw}
          onChange={(event) => change(event.target.value)}
        />
      ) : (
        <span className="setting-edit__field" data-number={numeric || undefined}>
          <input
            id={id}
            className="setting-input"
            type={item.sensitive ? "password" : numeric ? "number" : "text"}
            step={kind === "number" ? "any" : undefined}
            autoComplete="off"
            list={zone ? `${id}-zones` : undefined}
            placeholder={
              item.sensitive
                ? item.source === "default"
                  ? undefined
                  : "••••••••"
                : item.nullable
                  ? t("admin:config.unset")
                  : undefined
            }
            value={raw}
            onChange={(event) => change(event.target.value)}
          />
          {unit ? (
            <span className="setting-edit__unit">
              {unit === "bytes" && raw ? measures.bytes(Number(raw)) : t(`admin:config.unit.${unit}`)}
            </span>
          ) : null}
        </span>
      )}
      {zone ? (
        <datalist id={`${id}-zones`}>
          {timeZones().map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      ) : null}
      {ready ? (
        <Button type="submit" disabled={busy}>
          <Icon name="check" size={14} />
          {t("admin:config.save")}
        </Button>
      ) : null}
    </form>
  );
}

export async function readSettings(): Promise<SettingItem[]> {
  return ((await api.GET("/api/v1/admin/config")).data as unknown as { settings: SettingItem[] }).settings;
}

export function useSettings() {
  return useQuery({ queryKey: ["admin", "config"], queryFn: readSettings });
}
