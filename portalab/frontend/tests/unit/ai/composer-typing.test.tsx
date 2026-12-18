import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Typing in the assistant was late: each key redrew every answer above it, and React rewrote the box's text,
// which over the media app's full pages restyled the whole document. A key now changes nothing in the page.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
const drawn = vi.hoisted(() => ({ answers: 0 }));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
vi.mock("../../../src/features/ai/panel/AnswerText", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/features/ai/panel/AnswerText")>();
  return {
    ...real,
    AnswerText: (props: ComponentProps<typeof real.AnswerText>) => {
      drawn.answers += 1;
      return real.AnswerText(props);
    },
  };
});

import { AiPanel } from "../../../src/features/ai/panel/AiPanel";
import { json } from "../../support/fake-api";

function sse(events: Array<[string, unknown]>): Response {
  const body = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("the assistant's composer", () => {
  it("redraws only itself while the member types", async () => {
    fake.handler = (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/ai/conversations" && request.method === "GET") return json(200, []);
      if (path === "/api/v1/ai/conversations")
        return json(201, {
          id: "c1",
          title: "",
          context: {},
          created_at: "2026-10-01T12:00:00Z",
          updated_at: "2026-10-01T12:00:00Z",
        });
      if (path.endsWith("/messages"))
        return sse([
          ["delta", { text: "A **long** answer" }],
          [
            "done",
            {
              content: "A **long** answer",
              sources: [],
              caveats: [],
              interpretation: false,
              pending_actions: [],
              message_id: "m1",
            },
          ],
        ]);
      return json(404, {});
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createMemoryRouter(
      [
        {
          path: "/",
          element: <AiPanel open onOpenChange={() => undefined} available autoNavigate={false} />,
        },
      ],
      { initialEntries: ["/"] },
    );
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "A question" } });
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    expect(await screen.findByText("long")).toBeTruthy();
    expect((box as HTMLTextAreaElement).value).toBe("");

    const before = drawn.answers;
    const changes: MutationRecord[] = [];
    const watch = new MutationObserver((records) => changes.push(...records));
    watch.observe(box, { childList: true, characterData: true, subtree: true });
    for (const value of ["a", "an", "ano", "anot", "anoth", "anothe", "another"])
      fireEvent.change(box, { target: { value } });
    expect((box as HTMLTextAreaElement).value).toBe("another");
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false);
    expect(drawn.answers).toBe(before);
    changes.push(...watch.takeRecords());
    watch.disconnect();
    expect(changes).toHaveLength(0);
    // what is sent is what the box holds, and it is emptied
    fireEvent.submit(box.closest("form") as HTMLFormElement);
    expect((box as HTMLTextAreaElement).value).toBe("");
    expect(await screen.findByText("another")).toBeTruthy();
  });
});
