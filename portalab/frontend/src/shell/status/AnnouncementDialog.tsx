import { Link } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { Dialog } from "../../design-system/components/Overlays";
import { useT } from "../../i18n/hooks/useT";
import { ANNOUNCEMENT_ICONS, type AnnouncementBanner, announcementTone } from "./portalStatus";
import { When } from "./StatusBanner";

/**
 * Issue 638: an announcement read whole — the banner and the control center only have room for its first
 * line. Its tone and dates, every paragraph of its text, and when it carries a link, a clear way on to
 * that page (with where it goes), so a member knows the button leaves the announcement.
 */
export function AnnouncementDialog({
  announcement,
  onClose,
}: {
  announcement: AnnouncementBanner | null;
  onClose: () => void;
}) {
  const t = useT();
  if (!announcement) return null;
  const tone = announcementTone(announcement.tone);
  const paragraphs = announcement.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <Dialog
      trigger={null}
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={announcement.title}
      closeLabel={t("notifications:banner.dialogClose")}
      footer={
        announcement.link ? (
          <Link to={announcement.link} className="ds-button ds-button--primary" onClick={onClose}>
            <Icon name="link" size={16} />
            {t("notifications:banner.open")}
          </Link>
        ) : null
      }
    >
      <div className="announcement-dialog" data-tone={tone}>
        <p className="announcement-dialog__meta">
          <span className="announcement-dialog__icon" aria-hidden="true">
            <Icon name={ANNOUNCEMENT_ICONS[tone]} size={14} />
          </span>
          <span className="announcement-dialog__eyebrow">{t("notifications:banner.announcement")}</span>
          {announcement.banner_until ? (
            <When starts={announcement.created_at} ends={announcement.banner_until} />
          ) : null}
        </p>
        {paragraphs.map((p, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static text split once
          <p key={i} className="announcement-dialog__text">
            {p}
          </p>
        ))}
        {announcement.link ? (
          <p className="announcement-dialog__link">
            <Icon name="link" size={14} />
            <span>{t("notifications:banner.leadsTo")}</span>
            <code>{announcement.link}</code>
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
