import { useQuery } from "@tanstack/react-query";
import { api } from "../../../api/client";
import { useTheme } from "../../../design-system/themes/ThemeProvider";
import { looksOf, useLooks } from "../../../design-system/visuals/vocabulary";
import { useT } from "../../../i18n/hooks/useT";
import { CHOICES } from "./layout";
import { type SettingItem, useSettingText } from "./text";

export interface Choice {
  value: string | number;
  label: string;
}

/** The looks members may wear (the visual packs'): the setting, its type, where its names are. */
const LOOKS: Record<string, readonly [type: string, names: string]> = {
  "ui.palette": ["palette", "notifications:palette.names"],
  "ui.ambient": ["ambient", "notifications:universe.ambients"],
  "ui.celebration": ["effect", "notifications:universe.celebrations"],
  "ui.levelUp": ["level_up", "notifications:levelUp.names"],
  "ui.notificationStyle": ["notification_style", "notifications:looks.styles"],
  "ui.notificationAnimation": ["notification_animation", "notifications:looks.animations"],
};
const THEMES = new Set(["ui.defaultTheme", "ui.theme"]);
const LANGUAGES = new Set(["i18n.defaultLanguage", "i18n.language"]);
const SERVERS = "health.pulseHidden";

/**
 * The values one chooses among: the ones the server declares, the ones the layout knows (free text on the
 * server), or what the portal has right now — its themes, looks, languages and servers. ``undefined``: typed.
 */
export function useChoices(item: SettingItem): Choice[] | undefined {
  const t = useT();
  const text = useSettingText();
  const { themes } = useTheme();
  const look = LOOKS[item.key];
  const looks = useLooks(Boolean(look));
  const languages = useQuery({
    queryKey: ["admin", "config", "languages"],
    enabled: LANGUAGES.has(item.key),
    staleTime: 60_000,
    queryFn: async () =>
      ((await api.GET("/api/v1/i18n/public/languages")).data as unknown as {
        items: Array<{ code: string; name_native: string }>;
      }) ?? null,
  });
  const servers = useQuery({
    queryKey: ["admin", "config", "servers"],
    enabled: item.key === SERVERS,
    queryFn: async () =>
      ((await api.GET("/api/v1/infrastructure/pulse")).data as unknown as {
        servers?: Array<{ service_id: string; name: string }>;
      }) ?? null,
  });

  const declared = item.choices?.length ? (item.choices as Array<string | number>) : CHOICES[item.key];
  if (declared) return declared.map((value) => ({ value, label: text.choice(item.key, value) }));
  if (look) {
    const [type, names] = look;
    const named = (key: string) => {
      const name = t(`${names}.${key}`);
      return name.endsWith(`.${key}`) ? key.replace(/[-_]/g, " ") : name;
    };
    const keys = looksOf(looks.data, type).filter((key) => key !== "theme");
    return [
      { value: "theme", label: t("admin:config.fromTheme") },
      ...keys.map((value) => ({ value, label: named(value) })).sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }
  if (THEMES.has(item.key) && themes.length > 1) {
    const seen = new Map(themes.map((theme) => [theme.family ?? theme.key, theme.family ?? theme.name]));
    return [...seen]
      .map(([value, label]) => ({ value, label: label.charAt(0).toUpperCase() + label.slice(1) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }
  if (LANGUAGES.has(item.key) && languages.data?.items?.length)
    return languages.data.items.map(({ code, name_native }) => ({ value: code, label: name_native }));
  if (item.key === SERVERS && servers.data?.servers?.length)
    return servers.data.servers.map(({ service_id, name }) => ({ value: service_id, label: name }));
  return undefined;
}
