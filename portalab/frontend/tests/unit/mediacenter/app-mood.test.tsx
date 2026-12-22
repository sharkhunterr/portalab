import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 647: « Une envie ? » on the media tab — a wish in a sentence, up to five titles the assistant picks.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { KindFilters, KindPicking } from "../../../src/features/mediacenter/app/kindFilters";
import { MoodFinder } from "../../../src/features/mediacenter/app/mood";
import { AppContext } from "../../../src/features/mediacenter/app/ui";
import { json } from "../../support/fake-api";

const UNDERSTOOD = {
  kind: "game",
  platform: "Super Nintendo Entertainment System",
  genres: ["Platform"],
  max_minutes: null,
  year_from: null,
  year_to: null,
  for_kids: false,
  like: [],
};

function sse(events: Array<[string, unknown]>): Response {
  const body = events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

/** The answer told step by step, then the titles. */
function told(answer: unknown): Response {
  return sse([
    ["step", { step: "model" }],
    ["step", { step: "understand" }],
    ["step", { step: "search" }],
    ["step", { step: "choose", count: 3 }],
    ["step", { step: "write" }],
    ["done", answer],
  ]);
}

function serve(available: boolean, answer: (wish: string) => Response) {
  const wishes: string[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/v1/me/media/mood") return json(200, { available });
    if (request.method !== "POST" || url.pathname !== "/api/v1/me/media/mood/stream") return json(404, {});
    const { wish } = (await request.json()) as { wish: string };
    wishes.push(wish);
    return answer(wish);
  };
  return wishes;
}

function mount(open = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ open, peek: () => {} }}>
        <MoodFinder />
      </AppContext.Provider>
    </QueryClientProvider>,
  );
  return open;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("mood finder", () => {
  it("is hidden while the assistant cannot answer", async () => {
    serve(false, () => json(503, {}));
    mount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("asks with the wish and shows each pick with why, opening its page", async () => {
    const wishes = serve(true, () =>
      told({
        understood: UNDERSTOOD,
        items: [
          {
            id: "g-1",
            kind: "game",
            title: "Super Mario World",
            year: 1990,
            why: "The platform classic of the Super Nintendo.",
          },
        ],
      }),
    );
    const open = mount();
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "a retro platform game on Super Nintendo" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    const pick = await screen.findByRole("button", { name: /Super Mario World/ });
    expect(wishes).toEqual(["a retro platform game on Super Nintendo"]);
    expect(screen.getByText("The platform classic of the Super Nintendo.")).toBeTruthy();
    expect(screen.getByText("Super Nintendo Entertainment System")).toBeTruthy();
    expect(screen.getByText("Platform")).toBeTruthy();
    fireEvent.click(pick);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: "g-1" }), expect.anything());
  });

  it("an example asks at once; nothing found and refusals are said", async () => {
    let answer = (_: string) => told({ understood: { ...UNDERSTOOD, kind: null, genres: [] }, items: [] });
    const wishes = serve(true, (wish) => answer(wish));
    mount();
    const examples = await screen.findAllByRole("button", { name: /.+/ });
    const example = examples.find((button) => button.classList.contains("mc-chip")) as HTMLElement;
    fireEvent.click(example);
    await waitFor(() => expect(wishes).toHaveLength(1));
    expect(await screen.findByText(/Nothing in the library really fits/)).toBeTruthy();

    answer = () => json(429, { code: "ai.budget_exceeded" });
    fireEvent.click(screen.getByRole("button", { name: /Something else/ }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "a pirate story" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect((await screen.findByRole("alert")).textContent).toMatch(/today's AI allowance/);

    answer = () =>
      sse([
        ["step", { step: "model" }],
        ["error", { code: "ai.rate_limited" }],
      ]);
    fireEvent.change(input, { target: { value: "a pirate story again" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Too many requests/));
  });

  it("tells each step while the assistant works", async () => {
    let finish: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    serve(true, () => {
      const encoder = new TextEncoder();
      const say = (name: string, data: unknown) =>
        encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(say("step", { step: "model" }));
          controller.enqueue(say("step", { step: "understand" }));
          controller.enqueue(say("step", { step: "search" }));
          controller.enqueue(say("step", { step: "choose", count: 12 }));
          await held;
          controller.enqueue(say("done", { understood: UNDERSTOOD, items: [] }));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    mount();
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "something to play" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    const steps = await screen.findByRole("status");
    await waitFor(() => expect(steps.textContent).toMatch(/Choosing among 12 titles/));
    expect(steps.textContent).toMatch(/Loading the model.*Reading your wish.*Searching the library/);
    expect(document.querySelector(".mc-mood")?.getAttribute("aria-busy")).toBe("true");
    finish();
    expect(await screen.findByText(/Nothing in the library really fits/)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the kinds ticked on the tab and keeps the wish to them (issue 659)", async () => {
    const sent: unknown[] = [];
    fake.handler = async (request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/api/v1/me/media/mood")
        return json(200, { available: true });
      if (request.method === "POST" && url.pathname === "/api/v1/me/media/mood/stream") {
        sent.push(await request.json());
        return told({ understood: { ...UNDERSTOOD, kind: null, platform: null, genres: [] }, items: [] });
      }
      return json(200, {});
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AppContext.Provider value={{ open: vi.fn(), peek: () => {} }}>
          <KindPicking>
            <KindFilters />
            <MoodFinder />
          </KindPicking>
        </AppContext.Provider>
      </QueryClientProvider>,
    );
    const input = await screen.findByRole("textbox");
    expect(screen.queryByText("Among:")).toBeNull(); // every kind: nothing to tell
    fireEvent.click(screen.getByRole("button", { name: "Films" }));
    const among = (await screen.findByText("Among:")).parentElement as HTMLElement;
    expect(among.textContent).toBe("Among:Movie");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "something thoughtful" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form") as HTMLFormElement);
    await waitFor(() => expect(sent).toEqual([{ wish: "something thoughtful", kinds: ["movie"] }]));
    expect(input).toBeTruthy();
  });
});
