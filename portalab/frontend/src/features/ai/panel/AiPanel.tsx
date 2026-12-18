import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { ThinkingSteps } from "../../../design-system/components/Thinking";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { maybe } from "../../automations/labels";
import { type AiRating, deleteConversation, rateAnswer, useConversations } from "../api";
import { ConfirmationCard } from "../confirmation/ConfirmationCard";
import { pageContext, pageLabel } from "../pageContext";
import { SourceList } from "../sources/SourceList";
import { AnswerText } from "./AnswerText";
import { NavigationSuggestion } from "./NavigationSuggestion";
import { type Usage, UsageMeter } from "./UsageMeter";
import { type ChatStep, useAiChat } from "./useAiChat";
import "../ai.css";

/**
 * The assistant (spec 018 T012; issue 171: a window of its own, reached from anywhere): a conversation in
 * bubbles — the member's questions on one side, the streamed answers on the other, laid out (lists, bold,
 * the portal's pages as links) with their numbered sources, proposed actions to confirm and page
 * suggestions; ideas to start with; the past conversations beside it. Centred on a computer, the whole
 * screen on a phone. When the assistant is unavailable it says so and nothing else is affected.
 */
export interface AiPanelProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  available: boolean;
  autoNavigate: boolean;
  context?: { route?: string; title?: string; question?: string; asked?: number } | undefined;
  /** issue 171: the assistant's name (the administrators'), else « Assistant » */
  name?: string | undefined;
  /** issue 171: today's allowance and what the member used of it (tokens) */
  quota?: Usage | undefined;
  /** issue 174: the administrators' questions to start with (none: the translated defaults) */
  ideas?: string[] | undefined;
}

export const IDEAS = ["services", "tickets", "news", "media"] as const;

export function AiPanel({
  open,
  onOpenChange,
  available,
  autoNavigate,
  context,
  name,
  quota,
  ideas,
}: AiPanelProps) {
  const t = useT();
  const format = useFormat();
  // issue 171: the page the member is on, in a few words (never more than the route and one line)
  const page = useMemo(() => (open ? pageContext(context?.route) : undefined), [open, context?.route]);
  const where = useMemo(() => (open ? pageLabel(context?.route) : undefined), [open, context?.route]);
  const chat = useAiChat(page);
  const conversations = useConversations(open && available);
  const client = useQueryClient();
  // issue 171: the allowance shown is refreshed once an answer is done
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each answer's end only
  useEffect(() => {
    if (!chat.busy) void client.invalidateQueries({ queryKey: ["ai", "status"] });
  }, [chat.busy]);
  const [history, setHistory] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  // issue 171: opened with a question (the search bar, a page's « ask the assistant »): asked at once
  const asked = context?.asked;
  const answered = useRef<number | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per question asked
  useEffect(() => {
    if (!open || !available || !asked || !context?.question || answered.current === asked) return;
    answered.current = asked;
    setHistory(false);
    void chat.send(context.question, { fresh: true });
  }, [asked, open, available]);
  // the newest words in view while they arrive
  const last = chat.messages[chat.messages.length - 1];
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the answer as it grows
  useEffect(() => {
    const node = log.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [chat.messages.length, last?.content, last?.streaming]);

  const ask = (text: string) => {
    if (!text.trim() || chat.busy) return false;
    setHistory(false);
    void chat.send(text);
    return true;
  };
  const fresh = () => {
    chat.reset();
    setHistory(false);
    window.setTimeout(() => input.current?.focus(), 0);
  };

  const docked = useDocked();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={!docked}>
      <DialogPrimitive.Portal>
        {docked ? null : <DialogPrimitive.Overlay className="ai-overlay" />}
        <DialogPrimitive.Content
          className="ai-modal"
          data-docked={docked || undefined}
          data-history={history || undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            input.current?.focus();
          }}
          // issue 181: a guided tour over the window leaves it open — its bubble sits outside, and is drawn
          // anew on « Next » before the click is judged (the clicked button is then gone from the page)
          // docked on a computer, the window stays open while the page behind it is used — closed by its ✕ or Esc
          onInteractOutside={(event) => {
            if (docked || document.querySelector(".tour")) event.preventDefault();
          }}
        >
          <header className="ai-modal__head">
            <span className="ai-modal__mark" aria-hidden="true">
              <Icon name="sparkles" size={20} />
            </span>
            <div className="ai-modal__titles">
              <DialogPrimitive.Title className="ai-modal__title">
                {name || t("ai:panel.title")}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="ai-modal__description">
                {t("ai:panel.description")}
              </DialogPrimitive.Description>
            </div>
            <div className="ai-modal__actions">
              {available && quota ? <UsageMeter usage={quota} /> : null}
              {available ? (
                <>
                  <button
                    type="button"
                    className="ai-icon-button"
                    aria-pressed={history}
                    data-tour="ai-history"
                    aria-label={t("ai:panel.history")}
                    title={t("ai:panel.history")}
                    onClick={() => setHistory(!history)}
                  >
                    <Icon name="clock" size={18} />
                  </button>
                  <button
                    type="button"
                    className="ai-icon-button"
                    aria-label={t("ai:panel.newConversation")}
                    title={t("ai:panel.newConversation")}
                    onClick={fresh}
                  >
                    <Icon name="plus" size={18} />
                  </button>
                </>
              ) : null}
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  className="ai-icon-button"
                  aria-label={t("ai:panel.close")}
                  title={t("ai:panel.close")}
                >
                  <Icon name="close" size={18} />
                </button>
              </DialogPrimitive.Close>
            </div>
          </header>

          {!available ? (
            <div className="ai-modal__body">
              <FunctionalState state="unavailable" label={t("ai:panel.unavailable")} />
            </div>
          ) : (
            <div className="ai-modal__body">
              {history ? (
                <nav className="ai-history" aria-label={t("ai:panel.history")}>
                  {conversations.data?.length ? (
                    <ul>
                      {conversations.data.map((c) => (
                        <li key={c.id} data-current={c.id === chat.conversationId || undefined}>
                          <button
                            type="button"
                            onClick={() => {
                              setHistory(false);
                              void chat.open(c.id);
                            }}
                          >
                            <span className="ai-history__title">{c.title || t("ai:panel.untitled")}</span>
                            <span className="ai-history__date">{format.dateTime(c.updated_at)}</span>
                          </button>
                          <button
                            type="button"
                            className="ai-icon-button"
                            aria-label={t("ai:panel.delete")}
                            title={t("ai:panel.delete")}
                            onClick={() => {
                              if (c.id === chat.conversationId) chat.reset();
                              void deleteConversation(c.id).then(() => conversations.refetch());
                            }}
                          >
                            <Icon name="trash" size={16} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="ai-meta">{t("ai:panel.empty")}</p>
                  )}
                </nav>
              ) : null}

              {where ? (
                // issue 171: what « this » means here — the page the member asks from
                <p className="ai-context">
                  <Icon name="map-pin" size={14} /> {t("ai:panel.context", { page: where })}
                </p>
              ) : null}
              <div className="ai-log" ref={log} role="log" aria-live="polite" aria-busy={chat.busy}>
                {chat.messages.length === 0 ? (
                  <div className="ai-welcome">
                    <span className="ai-welcome__mark" aria-hidden="true">
                      <Icon name="sparkles" size={28} />
                    </span>
                    <p className="ai-welcome__hello">{t("ai:panel.hello")}</p>
                    <div className="ai-ideas">
                      {(ideas?.length ? ideas : IDEAS.map((idea) => t(`ai:panel.idea.${idea}`))).map(
                        (idea) => (
                          <button key={idea} type="button" onClick={() => ask(idea)}>
                            {idea}
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                ) : null}
                {chat.messages.map((message, index) => (
                  <article
                    // biome-ignore lint/suspicious/noArrayIndexKey: messages are append-only within a conversation
                    key={index}
                    className="ai-bubble"
                    data-role={message.role}
                    aria-label={message.role === "user" ? t("ai:panel.you") : t("ai:panel.assistant")}
                  >
                    {message.role === "user" ? (
                      <>
                        <p className="ai-bubble__text">{message.content}</p>
                        <MessageActions
                          text={message.content}
                          resend={chat.busy ? undefined : () => ask(message.content)}
                          resendLabel={t("ai:panel.resend")}
                        />
                      </>
                    ) : (
                      <>
                        {message.content ? (
                          <AnswerText text={message.content} sources={message.sources} />
                        ) : null}
                        {message.streaming ? (
                          <ThinkingSteps
                            className="ai-steps"
                            compact={Boolean(message.content)}
                            steps={message.steps.map((step) => ({
                              id: step.id,
                              label: stepLabel(t, step),
                            }))}
                          />
                        ) : null}
                        {message.error ? (
                          <p className="ai-bubble__error" role="alert">
                            {errorText(t, message.error)}
                          </p>
                        ) : null}
                        {!message.streaming && !message.error ? (
                          <>
                            <SourceList
                              sources={message.sources}
                              caveats={message.caveats}
                              interpretation={message.interpretation && Boolean(message.content)}
                            />
                            <NavigationSuggestion
                              sources={message.sources}
                              autoNavigate={autoNavigate && index === chat.messages.length - 1}
                            />
                          </>
                        ) : null}
                        {message.pending.map((id) => (
                          <ConfirmationCard key={id} actionId={id} />
                        ))}
                        {!message.streaming && message.content ? (
                          <MessageActions
                            text={message.content}
                            resend={
                              chat.busy || !questionBefore(chat.messages, index)
                                ? undefined
                                : () => ask(questionBefore(chat.messages, index) ?? "")
                            }
                            resendLabel={t("ai:panel.retry")}
                          >
                            {message.messageId ? (
                              <Verdict
                                messageId={message.messageId}
                                rating={message.rating ?? null}
                                onRated={chat.rated}
                              />
                            ) : null}
                          </MessageActions>
                        ) : null}
                      </>
                    )}
                  </article>
                ))}
                {chat.error && !chat.messages.some((m) => m.error) ? (
                  <p className="ai-bubble__error" role="alert">
                    {errorText(t, chat.error)}
                    {chat.error === "ai.budget_exceeded" && quota?.shop ? (
                      <>
                        {" "}
                        <Link to="/marketplace?type=ai_capacity">{t("ai:panel.moreInShop")}</Link>
                      </>
                    ) : null}
                  </p>
                ) : null}
              </div>

              <Composer input={input} busy={chat.busy} onAsk={ask} onStop={chat.stop} />
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The browser grows the box with its words by itself (`field-sizing`); elsewhere it is measured. */
const SIZED_BY_CSS = typeof CSS !== "undefined" && Boolean(CSS.supports?.("field-sizing", "content"));

/** The box as tall as its words, up to 10 lines: measured anew only when words go (it may shrink). */
function fitHeight(node: HTMLTextAreaElement, event: Event) {
  const removed = "inputType" in event && String(event.inputType).startsWith("delete");
  if (removed) node.style.blockSize = "auto";
  else if (node.scrollHeight <= node.clientHeight) return;
  node.style.blockSize = `${Math.min(node.scrollHeight, 160)}px`;
}

/**
 * Where the member writes. The words stay the browser's (the box is not driven by React): a key pressed
 * changes nothing in the page, so nothing is restyled — React rewrote the box's text on each key, and over a
 * page as full as the media app's that restyled the whole document every time. Only « is there something to
 * send » is followed, for the send button; and the conversation above is never redrawn while writing.
 */
function Composer({
  input,
  busy,
  onAsk,
  onStop,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  busy: boolean;
  onAsk: (text: string) => boolean;
  onStop: () => void;
}) {
  const t = useT();
  const [filled, setFilled] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const box = input.current;
    if (!box || !onAsk(box.value)) return;
    box.value = "";
    box.style.blockSize = "";
    setFilled(false);
  };
  return (
    <form className="ai-composer" onSubmit={submit}>
      <label className="visually-hidden" htmlFor="ai-input">
        {t("ai:panel.placeholder")}
      </label>
      <textarea
        id="ai-input"
        ref={input}
        defaultValue=""
        maxLength={4000}
        rows={1}
        placeholder={t("ai:panel.placeholder")}
        onChange={(event) => {
          const something = event.target.value.trim().length > 0;
          if (something !== filled) setFilled(something);
          if (!SIZED_BY_CSS) fitHeight(event.currentTarget, event.nativeEvent);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
      {busy ? (
        <button
          type="button"
          className="ai-send"
          data-stop=""
          aria-label={t("ai:panel.stop")}
          title={t("ai:panel.stop")}
          onClick={onStop}
        >
          <Icon name="close" size={18} />
        </button>
      ) : (
        <button
          type="submit"
          className="ai-send"
          disabled={!filled}
          aria-label={t("ai:panel.send")}
          title={t("ai:panel.send")}
        >
          <Icon name="send" size={18} />
        </button>
      )}
    </form>
  );
}

/** The member's question an answer replied to (to ask it again). */
/** Issue 647: a step in words — a look-up by its tool's label, never its technical name. */
function stepLabel(t: ReturnType<typeof useT>, step: ChatStep): string {
  if (step.step !== "search") return t(`ai:panel.step.${step.step}`);
  const tool = maybe(t, `ai:tool.${step.tool}.label`, "");
  return tool ? t("ai:panel.step.search", { tool }) : t("ai:panel.step.searchAny");
}

function questionBefore(messages: { role: string; content: string }[], index: number): string | undefined {
  for (let at = index - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message?.role === "user") return message.content;
  }
  return undefined;
}

/** Issue 171 — under a message: copy it, send it again (a question) or ask again (an answer). */
function MessageActions({
  text,
  resend,
  resendLabel,
  children,
}: {
  text: string;
  resend: (() => void) | undefined;
  resendLabel: string;
  children?: ReactNode;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const plain = text.replace(/\s*\[\d{1,2}\]/g, ""); // without the source numbers
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(plain);
      else {
        // an older browser: the selection's copy
        const area = document.createElement("textarea");
        area.value = plain;
        area.setAttribute("readonly", "");
        area.style.position = "absolute";
        area.style.insetInlineStart = "-9999px";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="ai-actions">
      <button
        type="button"
        className="ai-action"
        aria-label={copied ? t("ai:panel.copied") : t("ai:panel.copy")}
        title={copied ? t("ai:panel.copied") : t("ai:panel.copy")}
        onClick={() => void copy()}
      >
        <Icon name={copied ? "check" : "copy"} size={14} />
        {copied ? <span>{t("ai:panel.copied")}</span> : null}
      </button>
      {resend ? (
        <button
          type="button"
          className="ai-action"
          aria-label={resendLabel}
          title={resendLabel}
          onClick={resend}
        >
          <Icon name="retry" size={14} />
        </button>
      ) : null}
      {children}
    </div>
  );
}

/**
 * Issue 176 — under an answer: « as expected » or « not as expected » (pressed again: taken back); « not »
 * opens a line to say what was expected. The member is told the rated answers reach the administrators.
 */
function Verdict({
  messageId,
  rating,
  onRated,
}: {
  messageId: string;
  rating: AiRating;
  onRated: (messageId: string, rating: AiRating) => void;
}) {
  const t = useT();
  const [writing, setWriting] = useState(false);
  const [comment, setComment] = useState("");
  const [state, setState] = useState<"idle" | "sent" | "failed">("idle");
  const give = async (next: AiRating, text = "") => {
    const before = rating;
    onRated(messageId, next);
    try {
      await rateAnswer(messageId, next, text);
      setState(text ? "sent" : "idle");
    } catch {
      onRated(messageId, before);
      setState("failed");
    }
  };
  const press = (choice: "up" | "down") => {
    const next = rating === choice ? null : choice;
    setWriting(next === "down");
    setState("idle");
    void give(next);
  };
  const send = (event: FormEvent) => {
    event.preventDefault();
    setWriting(false);
    void give("down", comment.trim());
  };
  return (
    <>
      <button
        type="button"
        className="ai-action"
        aria-pressed={rating === "up"}
        aria-label={t("ai:panel.verdict.up")}
        title={t("ai:panel.verdict.up")}
        onClick={() => press("up")}
      >
        <Icon name="thumbs-up" size={14} />
      </button>
      <button
        type="button"
        className="ai-action"
        aria-pressed={rating === "down"}
        aria-label={t("ai:panel.verdict.down")}
        title={t("ai:panel.verdict.down")}
        onClick={() => press("down")}
      >
        <Icon name="thumbs-down" size={14} />
      </button>
      {rating ? (
        <span className="ai-verdict__thanks" role="status">
          {state === "failed"
            ? t("ai:panel.verdict.failed")
            : state === "sent"
              ? t("ai:panel.verdict.sent")
              : t("ai:panel.verdict.thanks")}
        </span>
      ) : null}
      {writing ? (
        <form className="ai-verdict" onSubmit={send}>
          <label className="ai-verdict__label">
            {t("ai:panel.verdict.what")}
            <textarea
              className="ai-verdict__text"
              rows={2}
              maxLength={1000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </label>
          <p className="ai-verdict__notice">{t("ai:panel.verdict.notice")}</p>
          <div className="ai-verdict__buttons">
            <button type="button" className="ai-action" onClick={() => setWriting(false)}>
              {t("ai:panel.verdict.skip")}
            </button>
            <button type="submit" className="ai-action ai-action--primary" disabled={!comment.trim()}>
              {t("ai:panel.verdict.send")}
            </button>
          </div>
        </form>
      ) : null}
    </>
  );
}

function errorText(t: (id: string) => string, code: string): string {
  const known = ["ai.unavailable", "ai.rate_limited", "ai.budget_exceeded"];
  return t(known.includes(code) ? `ai:panel.error.${code}` : "ai:panel.error.generic");
}

/** On a computer (wider than a phone, with a mouse), the assistant is a window docked at the bottom right —
 * no veil over the page, which stays usable; on a phone, a sheet from the bottom, the page veiled. */
const DOCKED = "(min-width: 40.01rem) and (pointer: fine)";
function useDocked(): boolean {
  const [docked, setDocked] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(DOCKED).matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(DOCKED);
    const change = () => setDocked(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return docked;
}
