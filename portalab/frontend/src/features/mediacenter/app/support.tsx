import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { useMe } from "../../auth/useAuth";
import { imageUrl, useMediaDetail } from "../../media/api";
import { fieldLabel, formLabel, localizeForm } from "../../support/feedback/words";
import { type Incident, useIncident, useIncidents } from "../../support/incidents/api";
import { useLasting } from "../../support/incidents/IncidentParts";
import {
  type FieldDef,
  type TicketCard,
  useMyTickets,
  useSharedTickets,
  useTicket,
  useTicketActions,
  useTicketTypes,
} from "../../support/tickets/api";
import { FieldInputs, optionLabel } from "../../support/tickets/FieldInputs";
import { MediaSheet } from "../../support/tickets/MediaSheet";
import { isActive, moveLabel, stateLabel } from "../../support/tickets/TicketBadges";
import {
  Empty,
  Fab,
  Ghosts,
  Group,
  Item,
  Pill,
  Screen,
  Section,
  Tile,
  Tiles,
  useAgo,
  useAllowed,
} from "./kit";
import { STATE_TONE } from "./reports";
import { BottomSheet, Chips } from "./ui";
import "./content.css";

/**
 * Help in the phone app (issue 548): my tickets (where each stands, a conversation as messages, a reply written at
 * the bottom of the screen), opening a ticket (its kind as tiles, then a few words), my feedback (the forms, the
 * ones I am asked first, then what I sent and the team's replies) and the incidents (what is wrong, where it
 * stands, update after update).
 */

// --- my tickets ------------------------------------------------------------------------------------------
type TicketFilter = "active" | "done" | "all";

export function SupportView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const ago = useAgo();
  const allowed = useAllowed();
  const tickets = useMyTickets();
  const sharedData = useSharedTickets().data;
  const shared = sharedData?.items ?? [];
  const [filter, setFilter] = useState<TicketFilter>("active");
  const all = (tickets.data ?? []) as TicketCard[];
  const shown = all
    .filter((ticket) => filter === "all" || (filter === "active") === isActive(ticket.state))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const to = (path: string) => navigate(path, { viewTransition: true });
  return (
    <Screen title={t("support:mine.title")} scrolled={scrolled} back="/app/me">
      <Tiles label={t("media:center.support.more")}>
        {allowed("support.feedback") ? (
          <Tile
            icon="message"
            tone="help"
            label={t("support:mine.feedback")}
            onClick={() => to("/app/feedback")}
          />
        ) : null}
        {allowed("support.incidents") ? (
          <Tile
            icon="alert"
            tone="stats"
            label={t("support:incident.title")}
            onClick={() => to("/app/incidents")}
          />
        ) : null}
        {allowed("wiki.page") ? (
          <Tile icon="book-open" tone="content" label={t("wiki:title")} onClick={() => to("/app/wiki")} />
        ) : null}
      </Tiles>
      <div className="mc-pad">
        <Chips
          label={t("support:mine.title")}
          value={filter}
          onChange={setFilter}
          options={(["active", "done", "all"] as const).map((f) => ({
            value: f,
            label: t(`support:mine.${f}`),
          }))}
        />
      </div>
      {tickets.isPending ? (
        <Ghosts />
      ) : !shown.length ? (
        <Empty icon="ticket" title={t("support:mine.empty")} hint={t("support:mine.subtitle")} />
      ) : (
        <Group>
          {shown.map((ticket) => {
            const row = {
              icon: "ticket",
              tone:
                ticket.state === "waiting_user" ? "warning" : isActive(ticket.state) ? undefined : "muted",
              unread: ticket.state === "waiting_user",
              title: ticket.title,
              subtitle: `${ticket.reference} · ${ago(ticket.updated_at)}`,
              meta: <Pill tone={STATE_TONE[ticket.state]}>{stateLabel(t, ticket.state)}</Pill>,
              onClick: () => to(`/app/support/${ticket.id}`),
            };
            return ticket.media_id ? (
              <MediaTicketItem key={ticket.id} mediaId={ticket.media_id} {...row} />
            ) : (
              <Item key={ticket.id} {...row} />
            );
          })}
        </Group>
      )}
      {/* issue 622: below mine, apart, the open tickets other members opened about a title that I may see */}
      {filter !== "done" && shared.length ? (
        <section className="mc-settings mc-support__others" aria-label={t("support:mine.others")}>
          <h2 className="mc-row__title">{t("support:mine.others")}</h2>
          <p className="mc-muted mc-pad">{t("support:mine.othersHint")}</p>
          <ul>
            {shared.map((ticket) => (
              <MediaTicketItem
                key={ticket.id}
                mediaId={ticket.media_id}
                icon="flag"
                tone="warning"
                title={ticket.title}
                subtitle={ago(ticket.updated_at)}
                meta={<Pill tone={STATE_TONE[ticket.state]}>{stateLabel(t, ticket.state)}</Pill>}
                onClick={() =>
                  to(sharedData?.staff ? `/app/support/${ticket.id}` : `/app/title/${ticket.media_id}`)
                }
              />
            ))}
          </ul>
        </section>
      ) : null}
      {allowed("support.tickets") ? (
        <Fab icon="plus" label={t("support:mine.new")} onClick={() => to("/app/support/new")} />
      ) : null}
    </Screen>
  );
}

/**
 * A ticket (issue 548); ``team`` (issue 640): the support team's page of it, inside the app's administration — the
 * internal notes among the messages (and one to write), every state change, taking it, who asked, the feedback it
 * came from and the media's technical sheet.
 */
export function TicketView({
  scrolled,
  team = false,
  ticketId: given,
}: {
  scrolled: boolean;
  team?: boolean;
  /** the ticket, when the address holds it under another name (the administration's own routes) */
  ticketId?: string;
}) {
  const t = useT();
  const ago = useAgo();
  const format = useFormat();
  const id = useId();
  const params = useParams();
  const ticketId = given ?? params.id ?? "";
  const navigate = useNavigate();
  const me = useMe().data;
  const ticket = useTicket(ticketId);
  const actions = useTicketActions(ticketId);
  const [text, setText] = useState("");
  const [internal, setInternal] = useState(false);
  const data = ticket.data;
  const staff = team && Boolean(data?.staff);
  const people = (data?.people ?? {}) as Record<string, string>;
  const who = (author: string | null) =>
    author && author === me?.id
      ? t("support:ticket.you")
      : (author && people[author]) || t("support:ticket.team");
  const send = () => {
    const body = text.trim();
    if (!body) return;
    (staff && internal ? actions.note : actions.comment).mutate(body, {
      onSuccess: () => {
        setText("");
        setInternal(false);
      },
    });
  };
  const sending = actions.comment.isPending || actions.note.isPending;
  const closed = data ? ["closed", "cancelled"].includes(data.state) : true;
  // the team reads its internal notes among the messages; a member never sees them
  const comments = (data?.comments ?? []).filter((c) => staff || !c.internal);
  const file = useRef<HTMLInputElement>(null);
  const types = useTicketTypes();
  const typeLabel = (Array.isArray(types.data) ? types.data : []).find(
    (x) => x.key === data?.type_key,
  )?.label;
  // the member's own ticket: the changes it allows them (close it, reopen it…), as on the portal's page
  // the team's page: every change the workflow allows
  const transitions = data && (staff || !data.staff) ? data.transitions : [];
  const canTake = staff && Boolean(me?.id) && data?.assignee_id !== me?.id && !closed;
  const origin = data?.feedback as
    | { id: string; form: string; at: string; answers: { label: string; value: string }[] }
    | null
    | undefined;
  // one conversation: the messages and what happened in between (a state, an assignment, a file)
  const lines = [
    ...comments.map((c) => ({
      kind: "comment" as const,
      id: c.id,
      at: c.created_at,
      body: c.body,
      internal: c.internal,
      author: c.author_id ?? null,
    })),
    ...(data?.history ?? [])
      .filter((h) => h.kind !== "comment_added" && h.kind !== "created")
      .map((h) => ({
        kind: "event" as const,
        id: `h${h.seq}`,
        at: h.created_at,
        what: h.kind,
        data: (h.data ?? {}) as Record<string, unknown>,
        actor: h.actor_id ?? null,
      })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const assignment = (line: { data: Record<string, unknown>; actor: string | null }) => {
    const to = line.data.to ? String(line.data.to) : null;
    if (!to) return t("support:history.unassigned");
    const name = to === me?.id ? t("support:history.you") : (people[to] ?? null);
    return name ? t("support:history.assignedTo", { name }) : t("support:history.assignedTeam");
  };
  return (
    <Screen
      title={data?.reference ?? t("support:mine.title")}
      scrolled={scrolled}
      back={team ? "/app/admin/support/queue" : "/app/support"}
      className="mc-ticket"
    >
      {ticket.isPending ? (
        <Ghosts count={5} />
      ) : !data ? (
        <Empty page icon="ticket" title={t("support:ticket.notFound")} />
      ) : (
        <>
          <header className="mc-ticket__head mc-pad">
            <div className="mc-ticket__pills">
              <Pill tone={STATE_TONE[data.state]}>{stateLabel(t, data.state, data.state_label)}</Pill>
              <Pill>{t(`support:priority.${data.priority}`)}</Pill>
              {typeLabel ? <Pill tone="info">{typeLabel}</Pill> : null}
            </div>
            <h2>{data.title}</h2>
            <p className="mc-muted">
              {data.created_at
                ? t("support:ticket.opened", { when: format.date(data.created_at, "long") })
                : null}
              {data.updated_at && data.updated_at !== data.created_at
                ? ` · ${t("media:center.support.updated", { when: ago(data.updated_at) })}`
                : null}
            </p>
          </header>
          {data.media_id ? <TicketTitle id={data.media_id} /> : null}
          {/* the team: the media's files, streams and download, asked of the services when opened */}
          {staff && data.media_id ? (
            <div className="mc-portal__page mc-ticket__sheet">
              <MediaSheet ticketId={data.id} />
            </div>
          ) : null}
          {/* what the portal's page tells too: who has it, what it is about, its form's answers */}
          <Group title={t("media:center.support.details")}>
            {staff ? (
              <Item
                icon="user"
                title={t("media:center.support.requester")}
                meta={people[data.requester_id ?? ""] ?? data.requester_name ?? "—"}
              />
            ) : null}
            <Item
              icon="user"
              title={t("media:center.support.assignee")}
              meta={
                data.assignee_name ??
                (data.assignee_id ? t("support:history.assignedTeam") : t("media:center.support.unassigned"))
              }
            />
            {data.incident_reference && data.incident_id ? (
              <Item
                icon="alert"
                title={t("support:history.incident_linked")}
                meta={data.incident_reference}
                onClick={() => navigate(`/app/incidents/${data.incident_id}`)}
              />
            ) : null}
            {data.field_defs
              .filter((d) => String(d.key) in data.fields)
              .map((d) => (
                <Item
                  key={String(d.key)}
                  icon="list"
                  title={String(d.label)}
                  meta={String(data.fields[String(d.key)])}
                />
              ))}
            {data.tags?.length ? (
              <Item icon="tag" title={t("support:history.tag")} meta={data.tags.join(", ")} />
            ) : null}
          </Group>
          {/* the feedback it came from: its answers, as rows */}
          {origin ? (
            <Group
              title={t(staff ? "support:ticket.fromFeedback" : "support:ticket.fromMyFeedback", {
                form: origin.form,
                when: ago(origin.at),
              })}
            >
              {origin.answers.map((answer) => (
                <Item key={answer.label} icon="message" title={answer.label} subtitle={answer.value} />
              ))}
            </Group>
          ) : null}
          <ol className="mc-thread mc-pad" aria-label={t("support:ticket.conversation")}>
            {data.description ? (
              <li className="mc-bubble" data-mine={data.requester_id === me?.id || undefined}>
                <span className="mc-bubble__who">
                  {who(data.requester_id)}
                  {data.created_at ? ` · ${format.dateTime(data.created_at)}` : ""}
                </span>
                <p>{data.description}</p>
              </li>
            ) : null}
            {lines.map((line) =>
              line.kind === "comment" ? (
                <li
                  key={line.id}
                  className="mc-bubble"
                  data-mine={line.author === me?.id || undefined}
                  data-internal={line.internal || undefined}
                >
                  <span className="mc-bubble__who">
                    {line.internal ? (
                      <>
                        <Icon name="lock" size={11} /> {t("support:ticket.internal")} ·{" "}
                      </>
                    ) : null}
                    {who(line.author)} · {ago(line.at)}
                  </span>
                  <p>{line.body}</p>
                </li>
              ) : (
                <li key={line.id} className="mc-thread__event">
                  <Icon name={EVENT_ICON[line.what] ?? "check"} size={13} />
                  <span>
                    {line.what === "assignment" ? assignment(line) : t(`support:history.${line.what}`)}
                    {line.what === "transition" ? ` → ${stateLabel(t, String(line.data.to))}` : ""}
                  </span>
                  <small>{ago(line.at)}</small>
                </li>
              ),
            )}
            {!comments.length && !data.description ? (
              <li className="mc-muted mc-thread__none">{t("support:ticket.noComment")}</li>
            ) : null}
          </ol>
          {transitions.length || !closed || canTake ? (
            <div
              className="mc-ticket__actions mc-pad"
              role="toolbar"
              aria-label={t("support:ticket.actions")}
            >
              {transitions.map((tr) => (
                <button
                  key={String(tr.key)}
                  type="button"
                  className="mc-chip"
                  disabled={actions.transition.isPending}
                  onClick={() =>
                    actions.transition.mutate({ transition: String(tr.key), version: data.version })
                  }
                >
                  <Icon name="chevron-right" size={14} />
                  {moveLabel(t, String(tr.key), String(tr.label))}
                </button>
              ))}
              {canTake ? (
                <button
                  type="button"
                  className="mc-chip"
                  disabled={actions.assign.isPending}
                  onClick={() => me?.id && actions.assign.mutate(me.id)}
                >
                  <Icon name="user" size={14} />
                  {t("support:ticket.takeIt")}
                </button>
              ) : null}
              {closed ? null : (
                <button type="button" className="mc-chip" onClick={() => file.current?.click()}>
                  <Icon name={actions.upload.isPending ? "spinner" : "plus"} size={14} />
                  {t("support:ticket.attach")}
                </button>
              )}
              <input
                ref={file}
                type="file"
                hidden
                onChange={(event) => {
                  const picked = event.currentTarget.files?.[0];
                  if (picked) actions.upload.mutate(picked);
                }}
              />
            </div>
          ) : null}
          {actions.transition.isError ? (
            <p className="mc-error mc-pad" role="alert">
              {t("support:ticket.transitionFailed")}
            </p>
          ) : null}
          {actions.upload.isError ? (
            <p className="mc-error mc-pad" role="alert">
              {t("support:ticket.attachRejected")}
            </p>
          ) : null}
          {data.attachments.length ? (
            <Group title={t("support:ticket.attachments")}>
              {data.attachments.map((file) => (
                <li key={file.id} className="mc-item">
                  <a className="mc-setting mc-item__main" href={`/api/v1/tickets/attachments/${file.id}`}>
                    <span className="mc-setting__icon" aria-hidden="true">
                      <Icon name="link" size={18} />
                    </span>
                    <span className="mc-item__text">
                      <span className="mc-item__title">{file.filename}</span>
                      <span className="mc-item__sub">{Math.ceil(file.size / 1024)} KB</span>
                    </span>
                    <Icon name="download" size={16} />
                  </a>
                </li>
              ))}
            </Group>
          ) : null}
          {closed ? null : (
            <form
              className="mc-composer"
              data-internal={internal || undefined}
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              <label className="mc-sr" htmlFor={`${id}-reply`}>
                {t("support:ticket.comment")}
              </label>
              {staff ? (
                <button
                  type="button"
                  className="mc-composer__note"
                  aria-pressed={internal}
                  aria-label={t("support:ticket.internal")}
                  title={t("support:ticket.internal")}
                  onClick={() => setInternal(!internal)}
                >
                  <Icon name="lock" size={16} />
                </button>
              ) : null}
              <textarea
                id={`${id}-reply`}
                rows={1}
                value={text}
                maxLength={8000}
                placeholder={t(
                  internal ? "support:ticket.notePlaceholder" : "support:ticket.writePlaceholder",
                )}
                onChange={(event) => setText(event.target.value)}
              />
              <button
                type="submit"
                className="mc-composer__send"
                aria-label={t(internal ? "support:ticket.sendNote" : "support:ticket.send")}
                disabled={!text.trim() || sending}
              >
                <Icon name={sending ? "spinner" : "send"} size={18} />
              </button>
              {actions.comment.isError || actions.note.isError ? (
                <p className="mc-error" role="alert">
                  {t("support:ticket.sendFailed")}
                </p>
              ) : null}
            </form>
          )}
        </>
      )}
    </Screen>
  );
}

const EVENT_ICON: Record<string, string> = {
  transition: "chevron-right",
  assignment: "user",
  attachment_added: "link",
  incident_linked: "alert",
  reopened: "retry",
  closed: "check",
};

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
type Priority = (typeof PRIORITIES)[number];

export function NewTicketView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const id = useId();
  const navigate = useNavigate();
  const types = useTicketTypes();
  const { create } = useTicketActions("");
  const offered = (types.data ?? []).filter((type) => !type.media);
  const [chosen, setChosen] = useState("");
  const typeKey = chosen || (offered.length === 1 ? (offered[0]?.key ?? "") : "");
  const type = offered.find((x) => x.key === typeKey);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [values, setValues] = useState<Record<string, unknown>>({});
  const missing =
    create.error instanceof ApiError ? ((create.error.extensions.fields as string[] | undefined) ?? []) : [];
  const defs = ((type?.fields ?? []) as unknown as FieldDef[]).filter((f) => f.visibility !== "staff");
  const submit = () => {
    if (!type || !title.trim() || !description.trim()) return;
    create.mutate(
      { type_key: type.key, title: title.trim(), description: description.trim(), priority, fields: values },
      {
        onSuccess: (ticket) => navigate(`/app/support/${ticket.id}`, { replace: true, viewTransition: true }),
      },
    );
  };
  return (
    <Screen title={t("support:new.title")} scrolled={scrolled} back="/app/support">
      {types.isPending ? (
        <Ghosts count={3} />
      ) : !offered.length ? (
        <Empty page icon="ticket" title={t("media:center.support.noTypes")} />
      ) : (
        <>
          {offered.length > 1 ? (
            <section aria-label={t("support:new.type")}>
              <h2 className="mc-row__title">{t("support:new.type")}</h2>
              <div className="mc-kinds mc-pad">
                {offered.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className="mc-report__kind"
                    aria-pressed={option.key === typeKey}
                    onClick={() => setChosen(option.key)}
                  >
                    <Icon
                      name={
                        option.key.includes("bug")
                          ? "bug"
                          : option.key.includes("access")
                            ? "key"
                            : "lifebuoy"
                      }
                      size={22}
                    />
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          {type ? (
            <form
              className="mc-form mc-pad"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <label className="mc-field" htmlFor={`${id}-title`}>
                <span>{t("support:new.ticketTitle")}</span>
                <input
                  id={`${id}-title`}
                  value={title}
                  maxLength={200}
                  required
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className="mc-field" htmlFor={`${id}-text`}>
                <span>{t("support:new.problem")}</span>
                <textarea
                  id={`${id}-text`}
                  rows={5}
                  value={description}
                  maxLength={8000}
                  required
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
              <div className="mc-field">
                <span>{t("support:ticket.priority")}</span>
                <Chips
                  label={t("support:ticket.priority")}
                  value={priority}
                  onChange={setPriority}
                  wrap
                  options={PRIORITIES.map((p) => ({ value: p, label: t(`support:priority.${p}`) }))}
                />
              </div>
              {defs.length ? (
                <div className="mc-report__fields">
                  <FieldInputs defs={defs} values={values} onChange={setValues} errors={missing} />
                </div>
              ) : null}
              {create.isError ? (
                <p className="mc-error" role="alert">
                  {missing.length
                    ? t("support:new.missing", {
                        fields: missing
                          .map((key) => defs.find((d) => d.key === key)?.label ?? key)
                          .join(", "),
                      })
                    : t("support:new.failed")}
                </p>
              ) : null}
              <button
                type="submit"
                className="mc-button mc-button--primary mc-button--block"
                disabled={!title.trim() || !description.trim() || create.isPending}
              >
                <Icon name={create.isPending ? "spinner" : "send"} size={18} />
                {t("support:new.submit")}
              </button>
            </form>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// --- feedback --------------------------------------------------------------------------------------------
type Form = components["schemas"]["FeedbackFormOut"];
type FeedbackRequest = components["schemas"]["FeedbackRequestOut"];
type Mine = components["schemas"]["FeedbackOut"];
const FEEDBACK = ["support", "feedback-me"] as const;
const FORM_ICONS: Record<string, string> = {
  general: "message",
  bug_report: "bug",
  feature_request: "lightbulb",
  survey: "star",
};
const FEEDBACK_TONE: Record<string, string | undefined> = {
  new: "info",
  reviewed: "info",
  converted: "success",
};

export function FeedbackView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const ago = useAgo();
  const navigate = useNavigate();
  // issue 620: the built-in forms in the member's language
  const forms = useQuery({
    queryKey: [...FEEDBACK, "forms"],
    queryFn: async () => ((await api.GET("/api/v1/feedback/forms")).data ?? []) as Form[],
    select: (list) => list.map((form) => localizeForm(t, form)),
  });
  const requests = useQuery({
    queryKey: [...FEEDBACK, "requests"],
    queryFn: async () => ((await api.GET("/api/v1/me/feedback/requests")).data ?? []) as FeedbackRequest[],
    select: (list) => list.map((r) => ({ ...r, form: localizeForm(t, r.form) })),
  });
  const mine = useQuery({
    queryKey: [...FEEDBACK, "mine"],
    queryFn: async () => ((await api.GET("/api/v1/me/feedback")).data ?? []) as Mine[],
  });
  const [open, setOpen] = useState<Form | null>(null);
  const asked = (requests.data ?? []).filter((r) => !r.answered).map((r) => r.form);
  const askedKeys = new Set(asked.map((f) => f.key));
  const everyday = (forms.data ?? []).filter((f) => !askedKeys.has(f.key) && !f.requested);
  const sent = [...(mine.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <Screen title={t("support:feedback.title")} scrolled={scrolled} back="/app/me">
      <p className="mc-muted mc-pad">{t("support:feedback.pitch")}</p>
      {forms.isPending ? (
        <Ghosts count={3} />
      ) : (
        <>
          {asked.length ? (
            <Group title={t("support:feedback.asked", { count: asked.length })}>
              {asked.map((form) => (
                <Item
                  key={form.key}
                  icon={FORM_ICONS[form.kind] ?? "star"}
                  tone="warning"
                  unread
                  title={form.label}
                  subtitle={form.description}
                  onClick={() => setOpen(form)}
                />
              ))}
            </Group>
          ) : null}
          {everyday.length ? (
            <Group title={t("support:feedback.give")}>
              {everyday.map((form) => (
                <Item
                  key={form.key}
                  icon={FORM_ICONS[form.kind] ?? "message"}
                  title={form.label}
                  subtitle={form.description || t(`support:feedback.kindHint.${form.kind}`)}
                  onClick={() => setOpen(form)}
                />
              ))}
            </Group>
          ) : null}
        </>
      )}
      <Group title={t("support:feedback.mine")}>
        {mine.isPending ? null : !sent.length ? (
          <li className="mc-item">
            <span className="mc-setting mc-item__main mc-muted">{t("support:feedback.mineEmpty")}</span>
          </li>
        ) : (
          sent.map((item) => (
            <Item
              key={item.id}
              icon={FORM_ICONS[item.kind] ?? "message"}
              title={item.form_label ? formLabel(t, item.form_key, item.form_label) : item.form_key}
              subtitle={
                item.reply ? `${t("support:feedback.teamReply")} — ${item.reply}` : ago(item.created_at)
              }
              meta={
                <Pill tone={FEEDBACK_TONE[item.status]}>{t(`support:feedback.status.${item.status}`)}</Pill>
              }
              onClick={() => navigate(`/app/feedback/${item.id}`)}
            />
          ))
        )}
      </Group>
      {open ? <AnswerSheet form={open} onClose={() => setOpen(null)} /> : null}
    </Screen>
  );
}

/** One form filled in a sheet; sent, it thanks and the lists refresh. */
type MyFeedback = components["schemas"]["MyFeedbackDetail"];
const FEEDBACK_EVENT_ICON: Record<string, string> = {
  read: "eye",
  closed: "check",
  reopened: "retry",
  rewarded: "gift",
  converted: "ticket",
};

/** An answer as the member gave it: the stars, the choice's words, the text. */
type Answer = NonNullable<MyFeedback["answers"]>[number];
function answerText(t: ReturnType<typeof useT>, answer: Answer): string {
  const value = answer.value;
  if (answer.type === "rating" && typeof value === "number") return t("support:rating.value", { value });
  if (Array.isArray(value)) return value.map((v) => optionLabel(t, String(v))).join(", ");
  if (typeof value === "boolean") return t(`support:option.${value ? "yes" : "no"}`);
  if (answer.options?.length) return optionLabel(t, String(value));
  return String(value);
}

/**
 * Issue 620: one feedback I sent — my answers beside their questions, then what the team did about it (its
 * replies as messages, its reading, its closing, its reward, the ticket it became).
 */
export function FeedbackDetailView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const ago = useAgo();
  const format = useFormat();
  const navigate = useNavigate();
  const { id = "" } = useParams();
  const item = useQuery({
    queryKey: [...FEEDBACK, "one", id],
    enabled: Boolean(id),
    retry: false,
    queryFn: async () =>
      (await api.GET("/api/v1/me/feedback/{feedback_id}", { params: { path: { feedback_id: id } } }))
        .data as MyFeedback,
  });
  const data = item.data;
  const answers = data?.answers ?? [];
  const history = data?.history ?? [];
  // the ticket it became, the member's own: opened from here
  const ticket = history
    .map((event) => (event.detail ?? {}) as Record<string, unknown>)
    .find((detail) => detail.target === "ticket" && detail.id)?.id;
  const title = data?.form_label ? formLabel(t, data.form_key, data.form_label) : t("support:feedback.title");
  return (
    <Screen title={title} scrolled={scrolled} back="/app/feedback" className="mc-ticket">
      {item.isPending ? (
        <Ghosts count={4} />
      ) : !data ? (
        <Empty page icon="message" title={t("support:feedback.notFound")} />
      ) : (
        <>
          <header className="mc-ticket__head mc-pad">
            <div className="mc-ticket__pills">
              <Pill tone={FEEDBACK_TONE[data.status]}>{t(`support:feedback.status.${data.status}`)}</Pill>
              {(data.rewards ?? []).map((reward) => (
                <Pill key={reward} tone="success">
                  <Icon name="gift" size={12} />
                  {reward}
                </Pill>
              ))}
            </div>
            <p className="mc-muted">
              {t("support:feedback.sentOn", { when: format.date(data.created_at, "long") })}
            </p>
          </header>
          {answers.length ? (
            <section className="mc-settings mc-answers" aria-label={t("support:feedback.sentWords")}>
              <h2 className="mc-row__title">{t("support:feedback.sentWords")}</h2>
              <dl>
                {answers.map((answer) => (
                  <div key={answer.key} className="mc-answer">
                    <dt>{fieldLabel(t, data.form_key, answer.key, answer.label)}</dt>
                    <dd>{answerText(t, answer)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          <h2 className="mc-row__title">{t("support:feedback.followUp")}</h2>
          <ol className="mc-thread mc-pad" aria-label={t("support:feedback.followUp")}>
            <li className="mc-thread__event">
              <Icon name="send" size={13} />
              <span>{t("support:feedback.event.sent")}</span>
              <small>{ago(data.created_at)}</small>
            </li>
            {history.map((event) => {
              const detail = (event.detail ?? {}) as Record<string, unknown>;
              if (event.kind === "replied")
                return (
                  <li key={`${event.kind}-${event.at}`} className="mc-bubble">
                    <span className="mc-bubble__who">
                      {t("support:feedback.event.replied")} · {ago(event.at)}
                    </span>
                    <p>{event.text}</p>
                  </li>
                );
              const target = String(detail.target ?? "");
              const words =
                event.kind === "converted"
                  ? t(`support:feedback.event.converted.${target}`, { label: String(detail.label ?? "") })
                  : event.kind === "rewarded"
                    ? t("support:feedback.event.rewarded", { what: String(detail.label ?? "") })
                    : t(`support:feedback.event.${event.kind}`);
              return (
                <li key={`${event.kind}-${event.at}`} className="mc-thread__event">
                  <Icon name={FEEDBACK_EVENT_ICON[event.kind] ?? "check"} size={13} />
                  <span>{words}</span>
                  <small>{ago(event.at)}</small>
                </li>
              );
            })}
          </ol>
          {ticket ? (
            <div className="mc-ticket__actions mc-pad">
              <button
                type="button"
                className="mc-chip"
                onClick={() => navigate(`/app/support/${String(ticket)}`)}
              >
                <Icon name="ticket" size={14} />
                {t("support:feedback.openTicket")}
              </button>
            </div>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function AnswerSheet({ form, onClose }: { form: Form; onClose: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const submit = useMutation({
    mutationFn: async () =>
      (await api.POST("/api/v1/feedback", { body: { form_key: form.key, values } as never })).data,
    onSuccess: () => void client.invalidateQueries({ queryKey: FEEDBACK }),
  });
  const invalid =
    submit.error instanceof ApiError ? ((submit.error.extensions.fields as string[] | undefined) ?? []) : [];
  if (submit.isSuccess)
    return (
      <BottomSheet label={form.label} onClose={onClose}>
        <div className="mc-report__done" role="status">
          <span className="mc-report__check" aria-hidden="true">
            <Icon name="check" size={34} />
          </span>
          <h2>{t("support:feedback.thanks")}</h2>
          <button type="button" className="mc-button mc-button--primary" onClick={onClose}>
            {t("media:center.close")}
          </button>
        </div>
      </BottomSheet>
    );
  return (
    <BottomSheet
      label={form.label}
      title={form.label}
      onClose={onClose}
      footer={
        <button
          type="button"
          className="mc-button mc-button--primary mc-button--block"
          disabled={submit.isPending}
          onClick={() => submit.mutate()}
        >
          <Icon name={submit.isPending ? "spinner" : "send"} size={18} />
          {t("support:feedback.send")}
        </button>
      }
    >
      {form.description ? <p className="mc-muted">{form.description}</p> : null}
      <div className="mc-report__fields">
        <FieldInputs
          defs={(form.fields ?? []) as unknown as FieldDef[]}
          values={values}
          onChange={setValues}
          errors={invalid}
        />
      </div>
      {submit.isError ? (
        <p className="mc-error" role="alert">
          {invalid.length ? t("support:feedback.fix") : t("support:feedback.failed")}
        </p>
      ) : null}
    </BottomSheet>
  );
}

// --- incidents -------------------------------------------------------------------------------------------
const SEVERITY_TONE: Record<string, string> = { minor: "warning", major: "critical", critical: "critical" };

export function IncidentsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const ago = useAgo();
  const incidents = useIncidents();
  const all = (incidents.data ?? []) as Incident[];
  const open = all.filter((i) => i.state !== "resolved");
  const resolved = all.filter((i) => i.state === "resolved").slice(0, 30);
  const row = (incident: Incident) => (
    <Item
      key={incident.id}
      icon={incident.state === "resolved" ? "check" : "alert"}
      tone={incident.state === "resolved" ? "success" : SEVERITY_TONE[incident.severity]}
      title={incident.title}
      subtitle={incident.summary || `${incident.reference} · ${t(`support:state.${incident.state}`)}`}
      meta={ago(incident.resolved_at ?? incident.updated_at ?? incident.created_at)}
      onClick={() => navigate(`/app/incidents/${incident.id}`, { viewTransition: true })}
    />
  );
  return (
    <Screen title={t("support:incident.title")} scrolled={scrolled} back="/app/me">
      {incidents.isPending ? (
        <Ghosts />
      ) : (
        <>
          {open.length ? (
            <Group title={t("support:incident.count", { count: open.length })}>{open.map(row)}</Group>
          ) : (
            <Empty icon="heart" title={t("support:incident.allGood")} />
          )}
          {resolved.length ? (
            <Group title={t("support:incident.filter.resolved")}>{resolved.map(row)}</Group>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const INCIDENT_STEPS = ["investigating", "identified", "monitoring", "resolved"] as const;

const STEP_ICONS: Record<(typeof INCIDENT_STEPS)[number], string> = {
  investigating: "search",
  identified: "target",
  monitoring: "eye",
  resolved: "check",
};

/** Issue 620: an incident in the app — its state in a beacon of its severity's colour, where it stands on its four
 * steps, the services it touches, and what the team said, the latest first. */
export function IncidentView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const lasting = useLasting();
  const { id = "" } = useParams();
  const incident = useIncident(id);
  const data = incident.data;
  const updates = [...(data?.updates ?? [])].sort((a, b) => b.seq - a.seq);
  const current = data ? INCIDENT_STEPS.indexOf(data.state as (typeof INCIDENT_STEPS)[number]) : -1;
  const resolved = data?.state === "resolved";
  return (
    <Screen
      title={data?.reference ?? t("support:incident.title")}
      scrolled={scrolled}
      back="/app/incidents"
      className="mc-incident"
    >
      {incident.isPending ? (
        <Ghosts />
      ) : !data ? (
        <Empty page icon="alert" title={t("support:incident.noneHere")} />
      ) : (
        <>
          <section
            className="mc-incident__hero"
            data-severity={data.severity}
            data-resolved={resolved || undefined}
            aria-label={data.title}
          >
            <span className="mc-incident__beacon" aria-hidden="true">
              {resolved ? null : (
                <>
                  <span className="mc-incident__ring" />
                  <span className="mc-incident__ring" />
                </>
              )}
              <Icon name={resolved ? "check" : "alert"} size={28} />
            </span>
            <div className="mc-incident__pills">
              <span className="mc-incident__pill">{t(`support:severity.${data.severity}`)}</span>
              <span className="mc-incident__pill" data-state>
                {t(`support:state.${data.state}`)}
              </span>
            </div>
            <h2>{data.title}</h2>
            {data.summary ? <p className="mc-incident__summary">{data.summary}</p> : null}
            <p className="mc-incident__when">
              <Icon name="clock" size={14} />
              <span>
                {resolved
                  ? t("support:incident.lasted", { duration: lasting(data.created_at, data.resolved_at) })
                  : t("support:incident.since", { duration: lasting(data.created_at) })}
                {` · ${format.dateTime(data.created_at)}`}
              </span>
            </p>
          </section>

          <ol className="mc-incident__track mc-pad" aria-label={t(`support:state.${data.state}`)}>
            {INCIDENT_STEPS.map((step, index) => (
              <li
                key={step}
                data-done={index <= current || undefined}
                data-current={index === current || undefined}
                aria-current={index === current ? "step" : undefined}
              >
                <span className="mc-incident__dot" aria-hidden="true">
                  <Icon name={STEP_ICONS[step]} size={14} />
                </span>
                <span>{t(`support:state.${step}`)}</span>
              </li>
            ))}
          </ol>

          {data.services.length ? (
            <Section title={t("support:incident.services")}>
              <ul className="mc-incident__services mc-pad">
                {data.services.map((service) => (
                  <li key={service.id}>
                    <Icon name="server" size={14} />
                    {service.name}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {updates.length ? (
            <Section title={t("support:incident.timeline")}>
              <ol className="mc-incident__timeline mc-pad">
                {updates.map((update, index) => (
                  <li key={update.seq} data-state={update.state} data-latest={index === 0 || undefined}>
                    <span className="mc-incident__node" aria-hidden="true">
                      <Icon
                        name={STEP_ICONS[update.state as (typeof INCIDENT_STEPS)[number]] ?? "activity"}
                        size={13}
                      />
                    </span>
                    <div className="mc-incident__update">
                      <span className="mc-incident__update-head">
                        <strong>{t(`support:state.${update.state}`)}</strong>
                        <time dateTime={update.at} title={format.dateTime(update.at)}>
                          {ago(update.at)}
                        </time>
                      </span>
                      {update.message ? <p>{update.message}</p> : null}
                      <small>{format.dateTime(update.at)}</small>
                    </div>
                  </li>
                ))}
              </ol>
            </Section>
          ) : null}
        </>
      )}
    </Screen>
  );
}

/** The title a ticket is about, as the portal's ticket shows it (issue 620): its poster, title, year and kind —
 * a card that opens its page in the app. */
function TicketTitle({ id }: { id: string }) {
  const t = useT();
  const navigate = useNavigate();
  const data = useMediaDetail(id).data;
  const poster = data ? imageUrl(data.image_id) : null;
  return (
    <button
      type="button"
      className="mc-ticket__media"
      onClick={() => navigate(`/app/title/${id}`, { viewTransition: true })}
    >
      <span className="mc-ticket__poster">
        {poster ? <img src={poster} alt="" /> : <Icon name="film" size={24} />}
      </span>
      <span className="mc-ticket__about">
        <small>{t("media:center.support.media")}</small>
        <strong>{data?.title ?? "…"}</strong>
        {data ? (
          <span>
            {[data.year ? String(data.year) : null, t(`media:kind.${data.kind}`)].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </span>
      <Icon name="chevron-right" size={18} />
    </button>
  );
}

/** A ticket about a title, in the list: the title's poster instead of the ticket's icon (issue 620). */
export function MediaTicketItem({ mediaId, ...row }: { mediaId: string } & Parameters<typeof Item>[0]) {
  const art = imageUrl(useMediaDetail(mediaId).data?.image_id);
  return <Item {...row} art={art} />;
}
