import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, type ReactNode, useState } from "react";
import { api } from "../../../api/client";
import { LevelBadge } from "../../../design-system/components/Badges";
import { Icon } from "../../../design-system/components/Icon";
import { useExternalRevision } from "../../../design-system/visuals/registry";
import { useT } from "../../../i18n/hooks/useT";
import { type Equipped, shownEquipped } from "../../community/profile/looks";
import { LooksEditor } from "../../community/profile/ProfileCustomizer";
import { BannerArt, FramedAvatar, StyledName, WornBadge } from "../../community/profile/ProfileHero";
import { useStayInside } from "./stayInside";
import { BottomSheet } from "./ui";

/**
 * The top of a profile in the phone app (issue 678), wearing what the member chose as on the portal: the banner
 * (a design, or a film's backdrop) behind their framed avatar, the level badge's look, the name's style, a
 * title, up to three badges — and « Customise » on one's own.
 */
export function MemberHero({
  memberId,
  name,
  looks: worn,
  level,
  gained,
  avatarSrc,
  face,
  own = false,
  brief = false,
  className,
  children,
}: {
  memberId: string;
  name: string;
  looks: Equipped;
  level: number | null;
  /** a level just gained: its pill says so */
  gained?: boolean | undefined;
  avatarSrc?: string | null | undefined;
  /** drawn round the avatar when no frame is worn (« me »: how far I am in my level) */
  face?: ReactNode;
  own?: boolean;
  /** « me »: without the title and the badges, which are on my profile */
  brief?: boolean;
  className?: string | undefined;
  children?: ReactNode;
}) {
  const t = useT();
  useExternalRevision(); // a pack switched off or on changes what shows
  const looks = shownEquipped(worn);
  const [editing, setEditing] = useState(false);
  const stay = useStayInside();
  const banner = Boolean(looks.backdrop?.ref || (looks.banner && looks.banner !== "default"));
  const framed = Boolean(looks.frame && looks.frame !== "none");
  const badges = looks.badges?.items ?? [];
  return (
    <section
      className={className ? `mc-whohero ${className}` : "mc-whohero"}
      data-banner={banner || undefined}
    >
      {banner ? (
        <BannerArt
          banner={looks.banner ?? null}
          backdrop={looks.backdrop ?? null}
          className="mc-whohero__banner"
        />
      ) : null}
      <span className="mc-whohero__face">
        {face && !framed ? (
          face
        ) : (
          <FramedAvatar
            frame={looks.frame}
            name={name}
            userId={memberId}
            src={avatarSrc === undefined ? `/api/v1/users/${memberId}/avatar` : avatarSrc}
          />
        )}
        {level === null ? null : looks.level && looks.level !== "classic" ? (
          <span className="mc-whohero__level">
            <LevelBadge level={level} label={t("shell:levelLabel", { level })} look={looks.level} />
          </span>
        ) : (
          <span className="mc-me__level" data-gained={gained || undefined}>
            {t("community:progression.level", { level })}
          </span>
        )}
      </span>
      <h2 className="mc-me__name">
        <StyledName name={name} style={looks.name} />
      </h2>
      {looks.title && !brief ? (
        <p className="mc-whohero__title">
          <span className="mc-sr">{t("community:looks.wornTitle")} </span>
          <WornBadge item={looks.title} kind="title" />
        </p>
      ) : null}
      {badges.length && !brief ? (
        <ul className="mc-whohero__badges" aria-label={t("community:looks.wornBadges")}>
          {badges.map((badge, i) => (
            <li key={badge.key} style={{ "--i": i } as CSSProperties}>
              <WornBadge item={badge} kind="badge" />
            </li>
          ))}
        </ul>
      ) : null}
      {children}
      {looks.backdrop?.title ? (
        <p className="mc-muted mc-whohero__caption">
          {t("community:looks.backdropOf", { title: looks.backdrop.title })}
        </p>
      ) : null}
      {own ? (
        <button type="button" className="mc-button mc-whohero__edit" onClick={() => setEditing(true)}>
          <Icon name="palette" size={16} />
          {t("community:looks.customize")}
        </button>
      ) : null}
      {editing ? (
        <BottomSheet
          label={t("community:looks.title")}
          title={t("community:looks.title")}
          onClose={() => setEditing(false)}
        >
          {/* biome-ignore lint/a11y/noStaticElementInteractions: only keeps the links it holds in the app */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: a link's Enter is a click */}
          <div className="mc-looks" onClick={stay}>
            <LooksEditor name={name} memberId={memberId} />
          </div>
        </BottomSheet>
      ) : null}
    </section>
  );
}

/** The member's « About me », when they let me see it. */
export function MemberAbout({ memberId }: { memberId: string }) {
  const profile = useQuery({
    queryKey: ["identity", "profile", memberId],
    retry: false,
    queryFn: async () =>
      (await api.GET("/api/v1/users/{user_id}/profile", { params: { path: { user_id: memberId } } })).data as
        | { fields?: Array<{ key: string; value: string | null }> }
        | undefined,
  });
  const fields = profile.data?.fields;
  const about = Array.isArray(fields) ? fields.find((field) => field.key === "bio")?.value : null;
  return about ? <p className="mc-whohero__about mc-pad">{about}</p> : null;
}
