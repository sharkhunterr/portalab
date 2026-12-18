import { useCallback, useRef, useState } from "react";
import { ApiError } from "../../../state/regions";
import {
  type AiCaveat,
  type AiSource,
  type AiStep,
  createConversation,
  loadConversation,
  type PendingInfo,
  streamTurn,
} from "../api";

/** Issue 647: a step of an answer under way — the model loading, a look-up (``tool``), the writing. */
export interface ChatStep {
  id: string;
  step: AiStep | "search";
  tool?: string;
}

/** One rendered message: streamed text first, replaced by the sanitized final answer on ``done``. */
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources: AiSource[];
  caveats: AiCaveat[];
  interpretation: boolean;
  tools: string[];
  /** issue 647: where the answer is, while it streams */
  steps: ChatStep[];
  pending: string[];
  streaming: boolean;
  error?: string;
  /** issue 176: the answer as kept, and the member's verdict on it */
  messageId?: string;
  rating?: "up" | "down" | null;
}

const empty = (role: ChatMessage["role"], content = ""): ChatMessage => ({
  role,
  content,
  sources: [],
  caveats: [],
  interpretation: false,
  tools: [],
  steps: [],
  pending: [],
  streaming: false,
});

const WAIT_MS = 150_000; // longer than the provider's own timeout (120 s on the LAN)

export function useAiChat(context?: { route?: string; title?: string }) {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const patchLast = useCallback((update: (message: ChatMessage) => ChatMessage) => {
    setMessages((current) => [
      ...current.slice(0, -1),
      update(current[current.length - 1] ?? empty("assistant")),
    ]);
  }, []);

  const send = useCallback(
    async (text: string, options?: { fresh?: boolean }) => {
      const content = text.trim();
      if (!content || busy) return;
      let watchdog = 0;
      let stalled = false;
      setBusy(true);
      setError(null);
      try {
        // issue 171: a question asked from the search bar (or a page) starts a conversation of its own
        const fresh = Boolean(options?.fresh);
        const id = (fresh ? null : conversationId) ?? (await createConversation(context)).id;
        setConversationId(id);
        setMessages((current) => [
          ...(fresh ? [] : current),
          empty("user", content),
          { ...empty("assistant"), streaming: true, steps: [{ id: "model", step: "model" }] },
        ]);
        abort.current = new AbortController();
        // issue 171: a stream cut without an end (the server restarted, the network dropped) never
        // leaves the window waiting: past WAIT_MS the turn stops and says so
        const controller = abort.current;
        watchdog = window.setTimeout(() => {
          stalled = true;
          controller.abort();
        }, WAIT_MS);
        await streamTurn(
          id,
          content,
          (event) => {
            switch (event.event) {
              case "delta":
                patchLast((m) => ({ ...m, content: m.content + event.data.text }));
                break;
              case "step": {
                const step = event.data.step;
                patchLast((m) => ({
                  ...m,
                  // a step said twice (the model, already shown) is not repeated
                  steps:
                    step === "model" && m.steps.some((s) => s.step === "model")
                      ? m.steps
                      : [...m.steps, { id: `${step}-${m.steps.length}`, step }],
                }));
                break;
              }
              case "tool_call":
                patchLast((m) => ({
                  ...m,
                  tools: [...m.tools, event.data.name],
                  steps: [
                    // it looked something more up rather than write: that writing had not begun
                    ...(m.steps.at(-1)?.step === "write" ? m.steps.slice(0, -1) : m.steps),
                    {
                      id: event.data.id || `search-${m.steps.length}`,
                      step: "search",
                      tool: event.data.name,
                    },
                  ],
                }));
                break;
              case "pending_action":
                patchLast((m) => ({ ...m, pending: [...m.pending, (event.data as PendingInfo).id] }));
                break;
              case "error":
                setError(event.data.code);
                patchLast((m) => ({ ...m, streaming: false, error: event.data.code }));
                break;
              case "done":
                patchLast((m) => ({
                  ...m,
                  content: event.data.content,
                  sources: event.data.sources,
                  caveats: event.data.caveats,
                  interpretation: event.data.interpretation,
                  pending: event.data.pending_actions,
                  streaming: false,
                  ...(event.data.message_id ? { messageId: event.data.message_id, rating: null } : {}),
                }));
                break;
              default:
                break;
            }
          },
          abort.current.signal,
          context,
        );
      } catch (caught) {
        if ((caught as Error).name !== "AbortError" || stalled) {
          const code = stalled
            ? "ai.unavailable"
            : caught instanceof ApiError
              ? (caught.code ?? "generic")
              : "generic";
          setError(code);
          setMessages((current) =>
            current.filter((m) => !(m.role === "assistant" && m.streaming && !m.content)),
          );
        }
      } finally {
        window.clearTimeout(watchdog);
        patchLast((m) => (m.streaming ? { ...m, streaming: false } : m));
        setBusy(false);
      }
    },
    [busy, conversationId, context, patchLast],
  );

  const stop = useCallback(() => abort.current?.abort(), []);

  const open = useCallback(async (id: string) => {
    const detail = await loadConversation(id);
    setConversationId(id);
    setError(null);
    setMessages(
      detail.messages
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => {
          const blocks = m.blocks as Partial<{
            sources: AiSource[];
            caveats: AiCaveat[];
            interpretation: boolean;
            pending_actions: string[];
            error: string | null;
          }>;
          return {
            ...empty(m.role as ChatMessage["role"], m.content),
            sources: blocks.sources ?? [],
            caveats: blocks.caveats ?? [],
            interpretation: m.role === "assistant" && Boolean(blocks.interpretation),
            pending: blocks.pending_actions ?? [],
            ...(blocks.error ? { error: "ai.unavailable" } : {}),
            ...(m.role === "assistant" && m.id
              ? { messageId: m.id, rating: m.rating === 1 ? "up" : m.rating === -1 ? "down" : null }
              : {}),
          };
        }),
    );
  }, []);

  /** issue 176: a verdict given (or taken back) shows at once on its answer */
  const rated = useCallback((messageId: string, rating: "up" | "down" | null) => {
    setMessages((current) => current.map((m) => (m.messageId === messageId ? { ...m, rating } : m)));
  }, []);

  const reset = useCallback(() => {
    setConversationId(null);
    setMessages([]);
    setError(null);
  }, []);

  return { conversationId, messages, busy, error, send, stop, open, reset, rated };
}
