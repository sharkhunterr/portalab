import { Avatar } from "../../design-system/components/Avatar";
import { CountBadge } from "../../design-system/components/CountBadge";
import type { MenuItem } from "../../design-system/components/Overlays";
import { Menu } from "../../design-system/components/Overlays";
import { useMe } from "../../features/auth/useAuth";
import { chooseProfile } from "../../features/household/api";
import { useDevicesWaiting } from "../../features/media/connections/api";
import { useMediaAppsOpen } from "../../features/mediacenter/apps";
import { useT } from "../../i18n/hooks/useT";
import { useShellStrings } from "../strings";

/**
 * Personal menu behind the avatar (spec 027 FR-003/FR-012): profile and progression, then the user's
 * personal destinations (account, appearance, language, notification preferences, privacy, linked
 * accounts — the server-filtered ``personal`` navigation), the media center's apps in beta (issue 548: the phone
 * app, the TV app), then sign out. Radix menu: keyboard and touch.
 */
export interface PersonalEntry {
  key: string;
  label_key: string;
  icon?: string | null;
  route?: string | null;
}

export interface PersonalMenuProps {
  name: string;
  userId?: string | undefined;
  avatarUrl?: string | null | undefined;
  entries: readonly PersonalEntry[];
  onNavigate: (to: string) => void;
  onSignOut: () => void;
  showName?: boolean;
}

export function PersonalMenu({
  name,
  userId,
  avatarUrl,
  entries,
  onNavigate,
  onSignOut,
  showName = false,
}: PersonalMenuProps) {
  const strings = useShellStrings();
  const t = useT();
  const waiting = useDevicesWaiting(); // issue 682: new devices to recognise, in the settings
  const household = (useMe().data?.household_profiles ?? 0) > 0; // 032: « Who's there? » one tap away
  const profile = userId ? `/community/members/${userId}` : "/account"; // 027: the profile with its banner
  // issue 548: the media center's apps, in beta — for members who may watch, once the administrator opened them
  const apps = useMediaAppsOpen() === true;
  const beta: MenuItem[] = apps
    ? [
        {
          key: "beta.app",
          label: t("shell:beta.app"),
          icon: "smartphone",
          separated: true,
          onSelect: () => onNavigate("/app"),
        },
        { key: "beta.tv", label: t("shell:beta.tv"), icon: "tv", onSelect: () => onNavigate("/tv") },
      ]
    : [];
  const items: MenuItem[] = [
    ...(household
      ? [
          {
            key: "household.switch",
            label: t("household:switch"),
            icon: "users",
            onSelect: () => chooseProfile(),
          },
        ]
      : []),
    { key: "profile", label: strings.profile, icon: "user", onSelect: () => onNavigate(profile) },
    {
      key: "progression",
      label: strings.progression,
      icon: "trophy",
      onSelect: () => onNavigate("/progression"),
    },
    ...entries
      // the profile and the progression are above: an entry going there again is not repeated
      .filter((entry) => entry.route && entry.route !== profile && entry.route !== "/progression")
      .map((entry, index) => ({
        key: entry.key,
        label:
          waiting && entry.route === "/settings"
            ? `${strings.label(entry.label_key)} (${waiting})`
            : strings.label(entry.label_key),
        icon: entry.icon ?? undefined,
        separated: index === 0,
        onSelect: () => onNavigate(entry.route as string),
      })),
    ...beta,
    { key: "signout", label: strings.signOut, icon: "logout", separated: true, onSelect: onSignOut },
  ];
  return (
    <Menu
      label={strings.personalMenu}
      align="end"
      header={
        <span className="shell-me">
          <Avatar name={name} userId={userId} src={avatarUrl} size="lg" decorative />
          <span className="shell-me__name">{name}</span>
        </span>
      }
      trigger={
        <button type="button" className="shell-avatar-button" aria-label={`${strings.personalMenu}: ${name}`}>
          <Avatar name={name} userId={userId} src={avatarUrl} decorative />
          <CountBadge count={waiting} label={t("media:connections.device.waiting", { count: waiting })} dot />
          {showName ? <span className="shell-avatar-button__name">{name}</span> : null}
        </button>
      }
      items={items}
    />
  );
}
