import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { type FieldDef, useTicketActions, useTicketTypes } from "../../support/tickets/api";
import { FieldInputs } from "../../support/tickets/FieldInputs";
import { useMediaTickets } from "../../support/tickets/MediaTickets";
import { PROBLEM_FIELD, useProblems } from "../../support/tickets/ReportMedia";
import { BottomSheet } from "./ui";

/**
 * « Report a problem » inside a title's page (issue 548, the phone app): what is wrong picked among tiles (the media
 * ticket type's own kinds of problem, else the portal's), a word if need be, sent as a ticket about this title
 * — the team sees the title in it. The reports already open on it are listed first, so nobody reports twice.
 */
export function ReportSheet({
  objectId,
  title,
  poster,
  facts,
  onClose,
}: {
  objectId: string;
  title: string;
  poster: string | null;
  facts: string;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const navigate = useNavigate();
  const client = useQueryClient();
  const types = useTicketTypes();
  const open = useMediaTickets(objectId);
  const { create } = useTicketActions("");
  const [kind, setKind] = useState("");
  const [text, setText] = useState("");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [created, setCreated] = useState<{ id: string; reference?: string | null | undefined } | null>(null);
  const type = Array.isArray(types.data) ? types.data.find((x) => x.media) : undefined;
  const defs = (type?.fields ?? []) as unknown as FieldDef[];
  const problems = useProblems(defs);
  const own = defs.some((f) => f.key === PROBLEM_FIELD && f.type === "select");
  const others = defs.filter((f) => f.key !== PROBLEM_FIELD);
  const chosen = problems.find((p) => p.value === kind);
  const missing =
    create.error instanceof ApiError ? ((create.error.extensions.fields as string[] | undefined) ?? []) : [];

  const send = () => {
    if (!type || !chosen) return;
    create.mutate(
      {
        type_key: type.key,
        title: t("support:media.ticketTitle", { problem: chosen.label, title }).slice(0, 200),
        description: text,
        fields: own ? { ...values, [PROBLEM_FIELD]: chosen.value } : values,
        priority: "normal",
        media_id: objectId,
      },
      {
        onSuccess: (ticket) => {
          setCreated({ id: ticket.id, reference: (ticket as { reference?: string | null }).reference });
          void client.invalidateQueries({ queryKey: ["support", "mine"] });
          void client.invalidateQueries({ queryKey: ["support", "media", objectId] });
          void client.invalidateQueries({ queryKey: ["support", "media-open"] });
        },
      },
    );
  };

  if (created)
    return (
      <BottomSheet label={t("support:media.report")} onClose={onClose}>
        <div className="mc-report__done" role="status">
          <span className="mc-report__check" aria-hidden="true">
            <Icon name="check" size={34} />
          </span>
          <h2>{t("media:center.report.sent")}</h2>
          <p>{t("support:media.done")}</p>
          {created.reference ? <p className="mc-report__ref">{created.reference}</p> : null}
          <div className="mc-report__done-actions">
            <button
              type="button"
              className="mc-button"
              onClick={() => navigate(`/support/tickets/${created.id}`)}
            >
              <Icon name="ticket" size={18} />
              {t("support:media.see")}
            </button>
            <button type="button" className="mc-button mc-button--primary" onClick={onClose}>
              {t("media:center.report.back")}
            </button>
          </div>
        </div>
      </BottomSheet>
    );

  const already = open.data?.items.filter((item) => item.open) ?? [];
  return (
    <BottomSheet
      label={t("support:media.report")}
      title={t("support:media.title")}
      onClose={onClose}
      footer={
        type ? (
          <button
            type="button"
            className="mc-button mc-button--primary mc-button--block"
            disabled={!chosen || create.isPending}
            onClick={send}
          >
            <Icon name={create.isPending ? "spinner" : "send"} size={18} />
            {t("support:media.submit")}
          </button>
        ) : null
      }
    >
      <div className="mc-report__media">
        {poster ? <img src={poster} alt="" /> : null}
        <span>
          <strong>{title}</strong>
          <small>{facts}</small>
        </span>
        <Icon name="warning" size={20} />
      </div>
      {already.length ? (
        <div className="mc-report__already">
          <Icon name="info" size={18} />
          <div>
            <strong>{t("support:media.openBadge", { count: already.length })}</strong>
            <ul>
              {already.slice(0, 3).map((item) => (
                <li key={item.id}>
                  {item.title}
                  {item.mine ? <em>{t("support:media.mine")}</em> : null}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {types.isPending ? (
        <p className="mc-muted">…</p>
      ) : !type ? (
        <p className="mc-muted">{t("media:center.report.none")}</p>
      ) : (
        <>
          <fieldset className="mc-report__kinds">
            <legend>{t("support:media.what")}</legend>
            {problems.map((problem) => (
              <button
                key={problem.value}
                type="button"
                className="mc-report__kind"
                aria-pressed={problem.value === kind}
                onClick={() => setKind(problem.value)}
              >
                <span className="mc-report__icon" aria-hidden="true">
                  <Icon name={problem.icon} size={18} />
                </span>
                <span>{problem.label}</span>
                {problem.value === kind ? <Icon name="check" size={16} /> : null}
              </button>
            ))}
          </fieldset>
          <label className="mc-field mc-report__words" htmlFor={`${id}-text`}>
            <span>{t("support:media.problem")}</span>
            <textarea
              id={`${id}-text`}
              rows={3}
              value={text}
              maxLength={4000}
              placeholder={t("support:media.lead")}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          {others.length ? (
            <div className="mc-report__fields">
              <FieldInputs defs={others} values={values} onChange={setValues} errors={missing} />
            </div>
          ) : null}
          {create.isError ? (
            <p className="mc-error" role="alert">
              {t("media:center.report.failed")}
            </p>
          ) : null}
        </>
      )}
    </BottomSheet>
  );
}
