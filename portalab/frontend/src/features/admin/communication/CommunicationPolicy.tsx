import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import { AdminSection, StatusBadge } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { CheckboxField, SelectField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useT } from "../../../i18n/hooks/useT";
import {
  CHANNELS,
  COMPANIONS,
  GROUPS,
  groupOfKey,
  SHOWN_WITH,
} from "../../notifications/preferences/NotificationPreferences";
import "../admin.css";

/**
 * Issue 584: the portal's communication policy — for each kind of notification and each channel (the
 * notification center, e-mail), what members get when they have not chosen (on or off by default), what is
 * required or forbidden, and whether members may change it; plus the default e-mail digest. A member's own
 * choice is kept unless the category is locked.
 */
type Channel = (typeof CHANNELS)[number];
type Mode = "on" | "off" | "required" | "forbidden";

interface Policy {
  mandatory_channels: Channel[];
  disabled_channels: Channel[];
  locked: boolean;
  default_channels: Channel[] | null;
}

export interface PolicyCategory {
  key: string;
  label_key: string;
  declared: { default_channels: Channel[]; mandatory_channels: Channel[]; user_mutable: boolean };
  policy: Policy;
  /** Only holders of a permission receive it (the portal's own errors: administrators). */
  restricted?: boolean;
}

interface PolicyData {
  categories: PolicyCategory[];
  digest: "off" | "daily" | "weekly";
}

export const POLICY_KEY = ["admin", "notifications", "policy"] as const;
const MODES: readonly Mode[] = ["on", "off", "required", "forbidden"];

export function modeOf(category: PolicyCategory, channel: Channel): Mode | "always" {
  if (category.declared.mandatory_channels.includes(channel)) return "always";
  const { policy } = category;
  if (policy.mandatory_channels.includes(channel)) return "required";
  if (policy.disabled_channels.includes(channel)) return "forbidden";
  const defaults = policy.default_channels ?? category.declared.default_channels;
  return defaults.includes(channel) ? "on" : "off";
}

/** The policy once one channel's mode changed; the defaults stay ``null`` while they are the category's. */
export function withMode(category: PolicyCategory, channel: Channel, mode: Mode): Policy {
  const { policy, declared } = category;
  const drop = (list: Channel[]) => list.filter((c) => c !== channel);
  const mandatory =
    mode === "required" ? [...drop(policy.mandatory_channels), channel] : drop(policy.mandatory_channels);
  const disabled =
    mode === "forbidden" ? [...drop(policy.disabled_channels), channel] : drop(policy.disabled_channels);
  let defaults = new Set(policy.default_channels ?? declared.default_channels);
  if (mode === "on") defaults.add(channel);
  if (mode === "off") defaults.delete(channel);
  defaults = new Set(CHANNELS.filter((c) => defaults.has(c)));
  const same =
    defaults.size === declared.default_channels.length &&
    declared.default_channels.every((c) => defaults.has(c));
  return {
    mandatory_channels: mandatory,
    disabled_channels: disabled,
    locked: policy.locked,
    default_channels: same ? null : [...defaults],
  };
}

function customized(policy: Policy): boolean {
  return (
    policy.locked ||
    policy.default_channels !== null ||
    policy.mandatory_channels.length > 0 ||
    policy.disabled_channels.length > 0
  );
}

type Change = { key: string; policy: Policy };
const RESET: Policy = {
  mandatory_channels: [],
  disabled_channels: [],
  locked: false,
  default_channels: null,
};

/**
 * One line per kind of notification, as members see it: a category and its e-mail companion (« Pannes de
 * services » and its e-mail twin) share a line — the e-mail channel is the companion's, the rest goes to both.
 */
function Row({
  category,
  companion,
  onSave,
}: {
  category: PolicyCategory;
  companion?: PolicyCategory | undefined;
  onSave: (changes: Change[]) => void;
}) {
  const t = useT();
  const label = t(category.label_key);
  const fixed = !category.declared.user_mutable;
  const holder = (channel: Channel) => (channel === "email" && companion ? companion : category);
  const all = companion ? [category, companion] : [category];
  const isCustom = all.some((c) => customized(c.policy));
  const setMode = (channel: Channel, mode: Mode) => {
    const targets = channel === "email" && companion ? [companion] : all;
    onSave(targets.map((c) => ({ key: c.key, policy: withMode(c, channel, mode) })));
  };
  return (
    <li className="comm-policy__row">
      <span className="comm-policy__label">
        <strong>{label}</strong>
        {category.restricted ? (
          <StatusBadge tone="neutral">{t("admin:commPolicy.restricted")}</StatusBadge>
        ) : null}
        {isCustom ? <StatusBadge tone="info">{t("admin:commPolicy.custom")}</StatusBadge> : null}
      </span>
      <span className="comm-policy__controls">
        {CHANNELS.map((channel) => {
          const mode = modeOf(holder(channel), channel);
          const name = t(`notifications:preferences.${channel}`);
          if (mode === "always") {
            return (
              <span key={channel} className="comm-policy__always">
                <span className="admin-muted">{name}</span>
                <span>
                  <Icon name="lock" size={12} /> {t("admin:commPolicy.always")}
                </span>
              </span>
            );
          }
          return (
            <SelectField
              key={channel}
              label={name}
              aria-label={`${label} — ${name}`}
              value={mode}
              onChange={(event) => setMode(channel, event.currentTarget.value as Mode)}
            >
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`admin:commPolicy.mode.${m}`)}
                </option>
              ))}
            </SelectField>
          );
        })}
        <CheckboxField
          label={t("admin:commPolicy.locked")}
          aria-label={`${label} — ${t("admin:commPolicy.locked")}`}
          checked={fixed || category.policy.locked}
          disabled={fixed}
          onChange={(event) => {
            const locked = event.currentTarget.checked;
            onSave(all.map((c) => ({ key: c.key, policy: { ...c.policy, locked } })));
          }}
        />
        {isCustom ? (
          <Button
            variant="ghost"
            aria-label={`${t("admin:commPolicy.reset")} — ${label}`}
            onClick={() => onSave(all.map((c) => ({ key: c.key, policy: RESET })))}
          >
            {t("admin:commPolicy.reset")}
          </Button>
        ) : null}
      </span>
    </li>
  );
}

export function CommunicationPolicy() {
  const t = useT();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: POLICY_KEY,
    queryFn: async () => (await api.GET("/api/v1/admin/notifications/policy")).data as unknown as PolicyData,
  });
  const save = useMutation({
    // one after the other: each write rewrites the whole policy, so two at once could lose one
    mutationFn: async (changes: Change[]) => {
      for (const { key, policy } of changes)
        await api.PUT("/api/v1/admin/notifications/categories/{key}", {
          params: { path: { key } },
          body: policy,
        });
    },
    onSuccess: () => void client.invalidateQueries({ queryKey: ["admin", "notifications"] }),
  });
  const digest = useMutation({
    mutationFn: async (mode: PolicyData["digest"]) =>
      api.PUT("/api/v1/admin/notifications/digest", { body: { mode } }),
    onSuccess: () => void client.invalidateQueries({ queryKey: POLICY_KEY }),
  });
  if (query.isPending) return <FunctionalState state="loading" />;
  if (query.isError || !query.data)
    return <FunctionalState state="unavailable" onRetry={() => query.refetch()} />;
  const data = query.data;
  // the companions ride on their category's line; reserved categories go with the administration's own
  const shown = data.categories.filter((c) => !SHOWN_WITH.has(c.key));
  const groupOf = (c: PolicyCategory) => (c.restricted ? "admin" : groupOfKey(c.key));
  const companionOf = (c: PolicyCategory) => data.categories.find((x) => x.key === COMPANIONS[c.key]);
  const customOf = (c: PolicyCategory) => [c, companionOf(c)].some((x) => x && customized(x.policy));
  const groups = [...GROUPS, { key: "other", icon: "bell", prefixes: [] }]
    .map((group) => ({
      ...group,
      items: shown.filter((c) => groupOf(c) === group.key),
    }))
    .filter((group) => group.items.length);
  return (
    <AdminSection
      title={t("admin:commPolicy.title")}
      description={t("admin:commPolicy.intro")}
      icon="bell"
      span="full"
    >
      <div className="comm-policy">
        <SelectField
          label={t("admin:commPolicy.digest")}
          hint={t("admin:commPolicy.digestHint")}
          value={data.digest}
          onChange={(event) => digest.mutate(event.currentTarget.value as PolicyData["digest"])}
        >
          {(["off", "daily", "weekly"] as const).map((mode) => (
            <option key={mode} value={mode}>
              {t(`notifications:preferences.digest.${mode}`)}
            </option>
          ))}
        </SelectField>
        {save.isError || digest.isError ? <FunctionalState state="error" /> : null}
        {groups.map((group) => (
          <details key={group.key} className="comm-policy__group">
            <summary>
              <Icon name={group.icon} size={16} />
              <span>{t(`account:notifications.group.${group.key}`)}</span>
              <span className="admin-muted">
                {t("admin:commPolicy.count", {
                  count: group.items.length,
                  custom: group.items.filter(customOf).length,
                })}
              </span>
            </summary>
            <ul className="comm-policy__list">
              {group.items.map((category) => (
                <Row
                  key={category.key}
                  category={category}
                  companion={companionOf(category)}
                  onSave={(changes) => save.mutate(changes)}
                />
              ))}
            </ul>
          </details>
        ))}
      </div>
    </AdminSection>
  );
}
