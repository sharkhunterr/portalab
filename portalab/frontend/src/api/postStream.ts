import { ApiError } from "../state/regions";
import { CSRF_HEADER, csrfToken } from "./client";

/**
 * An answer told as it is made (issue 647): a POST whose response is Server-Sent Events — the assistant's
 * turn, « Une envie ? »… Refusals before streaming (unavailable, rate, budget) throw an ``ApiError``.
 */
export interface SseEvent {
  event: string;
  data: unknown;
}

/** The ``event:``/``data:`` blocks of a stream's text (an incomplete last block is left out by the caller). */
export function parseSse(raw: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const block of raw.split("\n\n")) {
    const lines = block.trim().split("\n");
    const name = lines.find((l) => l.startsWith("event: "))?.slice(7);
    const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
    if (name && data) out.push({ event: name, data: JSON.parse(data) });
  }
  return out;
}

export async function postEventStream(
  url: string,
  body: unknown,
  onEvent: (event: SseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const token = csrfToken();
  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(token ? { [CSRF_HEADER]: token } : {}),
    },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok || !response.body) {
    const problem = (await response.json().catch(() => ({}))) as { code?: string; detail?: string };
    throw new ApiError(response.status, problem.detail ?? response.statusText, problem.code);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const cut = buffer.lastIndexOf("\n\n");
    if (cut < 0) continue;
    for (const event of parseSse(buffer.slice(0, cut))) onEvent(event);
    buffer = buffer.slice(cut + 2);
  }
  if (buffer.trim()) for (const event of parseSse(buffer)) onEvent(event);
}
