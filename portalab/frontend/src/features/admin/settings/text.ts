import { useMemo } from "react";
import { useT } from "../../../i18n/hooks/useT";

export interface SettingItem {
  key: string;
  description: string;
  sensitive: boolean;
  value: unknown;
  source: string;
  default?: unknown;
  /** 027: how it is edited — boolean, integer, number, string or json — and the allowed values.
   * ``multi``: several of a few (issue 478); ``list``: as many as one wants, of ``items`` (issue 669). */
  kind?: "boolean" | "integer" | "number" | "string" | "json" | "multi" | "list";
  items?: "string" | "integer";
  choices?: unknown[];
  /** it may be left empty */
  nullable?: boolean;
  /** where it may be set: ``global`` (the portal), ``user`` (each member's own preference)… */
  scopes?: string[];
  /** each member sets their own: the portal's value is only their default */
  user_overridable?: boolean;
}

/** A setting's title, sentence and choices in the administrator's language (its description otherwise). */
export function useSettingText() {
  const t = useT();
  return useMemo(() => {
    const read = (id: string, fallback: string) => {
      const text = t(`admin:${id}`);
      return text === id ? fallback : text;
    };
    return {
      label: (item: Pick<SettingItem, "key" | "description">) =>
        read(`setting.${item.key}.label`, item.description || item.key),
      hint: (item: Pick<SettingItem, "key">) => read(`setting.${item.key}.hint`, ""),
      choice: (key: string, value: unknown) =>
        read(`setting.${key}.choice.${value === "" ? "empty" : String(value)}`, String(value)),
      field: (key: string, name: string) => read(`setting.${key}.field.${name}`, name.replace(/[_-]/g, " ")),
    };
  }, [t]);
}
