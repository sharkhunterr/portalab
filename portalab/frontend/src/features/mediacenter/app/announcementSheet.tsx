import { type FormEvent, useId, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { type AnnouncementDraft, draftOf, useEditAnnouncement } from "../../../shell/status/announcementEdit";
import {
  ANNOUNCEMENT_TONES,
  type AnnouncementBanner,
  type AnnouncementTone,
  announcementTone,
} from "../../../shell/status/portalStatus";
import { ApiError } from "../../../state/regions";
import { BottomSheet, Chips } from "./ui";

/**
 * Correct an announcement from the status sheet (its banner shows the new wording at once): the title, the
 * message, the link, the kind (its colour), until when it shows and whether members may close it. The
 * notifications and e-mails it already sent stay as they went. For broadcasters; loaded when opened.
 */
export default function AnnouncementSheet({
  announcement,
  onClose,
}: {
  announcement: AnnouncementBanner;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const [draft, setDraft] = useState<AnnouncementDraft>(() => draftOf(announcement));
  const save = useEditAnnouncement(announcement.id, onClose);
  const patch = (change: Partial<AnnouncementDraft>) => setDraft((d) => ({ ...d, ...change }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(draft);
  };
  return (
    <BottomSheet
      label={t("media:center.status.editAnnouncement")}
      title={t("media:center.status.editAnnouncement")}
      onClose={onClose}
      footer={
        <button
          type="submit"
          form={`${id}-form`}
          className="mc-button mc-button--primary mc-button--block"
          disabled={draft.title.trim().length < 3 || save.isPending}
        >
          <Icon name={save.isPending ? "spinner" : "check"} size={18} />
          {t("media:center.status.saveAnnouncement")}
        </button>
      }
    >
      <form id={`${id}-form`} className="mc-announce" onSubmit={submit}>
        <Chips<AnnouncementTone>
          label={t("admin:announce.type")}
          wrap
          value={draft.tone}
          onChange={(tone) => patch({ tone })}
          options={ANNOUNCEMENT_TONES.map((tone) => ({
            value: tone,
            label: t(`admin:announce.types.${tone}`),
          }))}
        />
        <div className="mc-announce__preview" data-tone={announcementTone(draft.tone)} aria-hidden="true">
          <strong>{draft.title || t("admin:announce.previewTitle")}</strong>
          {draft.body ? <span>{draft.body.split("\n")[0]}</span> : null}
        </div>
        <label className="mc-field" htmlFor={`${id}-title`}>
          <span>{t("admin:announce.title")}</span>
          <input
            id={`${id}-title`}
            value={draft.title}
            minLength={3}
            maxLength={200}
            required
            onChange={(event) => patch({ title: event.target.value })}
          />
        </label>
        <label className="mc-field" htmlFor={`${id}-body`}>
          <span>{t("admin:announce.body")}</span>
          <textarea
            id={`${id}-body`}
            rows={4}
            maxLength={2000}
            value={draft.body}
            onChange={(event) => patch({ body: event.target.value })}
          />
        </label>
        <label className="mc-field" htmlFor={`${id}-link`}>
          <span>{t("admin:announce.link")}</span>
          <input
            id={`${id}-link`}
            value={draft.link}
            maxLength={256}
            placeholder="/news"
            onChange={(event) => patch({ link: event.target.value })}
          />
        </label>
        <label className="mc-field" htmlFor={`${id}-until`}>
          <span>{t("admin:announce.bannerUntil")}</span>
          <input
            id={`${id}-until`}
            type="datetime-local"
            value={draft.until}
            onChange={(event) => patch({ until: event.target.value })}
          />
        </label>
        <label className="mc-switch">
          <span>
            <strong>{t("admin:announce.closable")}</strong>
          </span>
          <input
            type="checkbox"
            checked={draft.dismissible}
            onChange={(event) => patch({ dismissible: event.target.checked })}
          />
        </label>
        {save.isError ? (
          <p className="mc-error" role="alert">
            {save.error instanceof ApiError ? save.error.message : t("admin:announce.failed")}
          </p>
        ) : null}
      </form>
    </BottomSheet>
  );
}
