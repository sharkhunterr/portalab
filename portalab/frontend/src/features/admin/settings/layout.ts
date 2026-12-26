import LAYOUT from "./layout.json";

/**
 * Issue 669 — where each setting of the portal is on the Configuration page: areas (« Media »), each a
 * few sections (« Video player ») in the order one goes through them, each with its everyday settings
 * (``keys``) and those rarely touched (``more``, behind « Advanced settings »). A setting with a richer editor
 * is said to be there (``covers``): in the section's own block, or on another administration page. ``state``
 * is what the portal remembers of a member (tours seen, a menu left open…): nothing to set.
 *
 * ``backend/tests/unit/admin/test_settings_layout.py`` fails when a setting is declared and not placed here.
 */
export interface SettingPage {
  to: string;
  /** its name in the menu: ``nav:nav.admin.<label>`` */
  label: string;
  covers?: string[];
}

export type Block = "signIn" | "provider" | "live" | "cache" | "email" | "policy";

export interface SettingSection {
  key: string;
  icon: string;
  keys?: string[];
  more?: string[];
  block?: Block;
  covers?: string[];
  pages?: SettingPage[];
}

export interface SettingArea {
  key: string;
  icon: string;
  sections: SettingSection[];
}

export const AREAS = LAYOUT.areas as SettingArea[];
/** The values of the settings the server keeps as free text or as a list, but which only take a few. */
export const CHOICES = LAYOUT.choices as Record<string, Array<string | number>>;
/** Texts of several lines. */
export const LONG_TEXTS: ReadonlySet<string> = new Set(LAYOUT.long);
export const STATE: ReadonlySet<string> = new Set(LAYOUT.state);

export interface Place {
  area: SettingArea;
  section: SettingSection;
  advanced: boolean;
  /** edited in the section's own block */
  block?: boolean;
  /** edited on another page */
  page?: SettingPage;
}

const PLACES = new Map<string, Place>();
for (const area of AREAS)
  for (const section of area.sections) {
    for (const key of section.keys ?? []) PLACES.set(key, { area, section, advanced: false });
    for (const key of section.more ?? []) PLACES.set(key, { area, section, advanced: true });
    for (const key of section.covers ?? []) PLACES.set(key, { area, section, advanced: false, block: true });
    for (const page of section.pages ?? [])
      for (const key of page.covers ?? []) PLACES.set(key, { area, section, advanced: false, page });
  }

/** Where a setting is; ``undefined`` for one no place was given yet (a plugin's): shown under « Other ». */
export function placeOf(key: string): Place | undefined {
  return PLACES.get(key);
}

/** The unit of a number, from the setting's name (« …Seconds », « …retention.audit.days »). */
const UNITS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Ms$/, "ms"],
  [/(Seconds|retryBackoff)$/, "seconds"],
  [/Minutes$|\.minutes$/, "minutes"],
  [/Hours$/, "hours"],
  [/(Days|\.days|Retention)$/, "days"],
  [/(Months|\.months)$/, "months"],
  [/Bytes$/, "bytes"],
  [/Mb$/, "megabytes"],
  [/Kbps$/, "kbps"],
  [/Margin$/, "percent"],
];
export function unitOf(key: string): string | undefined {
  return UNITS.find(([pattern]) => pattern.test(key))?.[1];
}
