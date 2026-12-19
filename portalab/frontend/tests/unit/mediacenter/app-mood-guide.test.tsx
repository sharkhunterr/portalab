import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 650: « Une envie ? » as questions — the kind first, then the assistant's questions one at a time,
// the answers above (each may be changed), then the titles.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { MoodFinder } from "../../../src/features/mediacenter/app/mood";
import { AppContext } from "../../../src/features/mediacenter/app/ui";
import { json } from "../../support/fake-api";

const UNDERSTOOD = {
  kind: "movie",
  platform: null,
  genres: ["Adventure"],
  max_minutes: null,
  year_from: null,
  year_to: null,
  for_kids: false,
  like: [],
};

const KIND = {
  topic: "kind",
  text: null,
  multiple: false,
  choices: [
    { id: "movie", label: "", count: 2 },
    { id: "game", label: "", count: 3 },
  ],
};

const MOOD = {
  topic: "mood",
  text: "What kind of evening?",
  multiple: true,
  choices: [
    { id: "mood-1", label: "Sea adventure", count: null, themes: ["pirates"], genres: ["aventure"] },
    { id: "mood-2", label: "Romantic", count: null, themes: ["love"], genres: ["romance"] },
  ],
};

type Answers = Array<{ topic: string; choices: Array<{ id: string; label?: string; themes?: string[] }> }>;

function serve(steps: Array<(answers: Answers) => Response>) {
  const asked: Answers[] = [];
  const proposed: Answers[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/api/v1/me/media/mood")
      return json(200, { available: true });
    if (request.method === "POST" && url.pathname === "/api/v1/me/media/mood/guide") {
      const { answers } = (await request.json()) as { answers: Answers };
      asked.push(answers);
      const step = steps.shift();
      return step ? step(answers) : json(500, {});
    }
    if (request.method === "POST" && url.pathname === "/api/v1/me/media/mood/guide/stream") {
      const { answers } = (await request.json()) as { answers: Answers };
      proposed.push(answers);
      const done = {
        understood: UNDERSTOOD,
        items: [{ id: "m-1", kind: "movie", title: "Pirates of the Caribbean", year: 2003, why: "Pirates." }],
      };
      const body = [
        ["step", { step: "search" }],
        ["step", { step: "choose", count: 1 }],
        ["done", done],
      ]
        .map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)
        .join("");
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    return json(404, {});
  };
  return { asked, proposed };
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AppContext.Provider value={{ open: vi.fn(), peek: () => {} }}>
        <MoodFinder />
      </AppContext.Provider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("mood guide", () => {
  it("asks the kind, then the assistant's question, then proposes the titles", async () => {
    const { asked, proposed } = serve([
      () => json(200, { question: KIND, matching: 5, understood: UNDERSTOOD }),
      () => json(200, { question: MOOD, matching: 2, understood: UNDERSTOOD }),
      () => json(200, { question: null, matching: 1, understood: UNDERSTOOD }),
    ]);
    mount();
    fireEvent.click(await screen.findByRole("tab", { name: /Guide me/ }));
    expect(screen.getByRole("tab", { name: /Guide me/ }).getAttribute("aria-selected")).toBe("true");
    expect(await screen.findByText("What are you in the mood for?")).toBeTruthy();
    expect(asked).toEqual([[]]);

    fireEvent.click(screen.getByRole("button", { name: /^Movie/ }));
    expect(await screen.findByText("What kind of evening?")).toBeTruthy();
    expect(asked[1]).toEqual([{ topic: "kind", choices: [{ id: "movie", label: "" }] }]);
    expect(screen.getByText("2 titles fit")).toBeTruthy();

    const adventure = screen.getByRole("button", { name: "Sea adventure" });
    fireEvent.click(adventure);
    expect(adventure.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));

    expect(await screen.findByText("Pirates of the Caribbean")).toBeTruthy();
    // the mood went back as it came, its words and genres with it
    expect(asked[2]?.[1]).toEqual({
      topic: "mood",
      choices: [{ id: "mood-1", label: "Sea adventure", themes: ["pirates"], genres: ["aventure"] }],
    });
    expect(proposed).toEqual([asked[2]]);
    expect(screen.getByRole("button", { name: /Change the answer: Mood/ }).textContent).toMatch(
      /Sea adventure/,
    );
  });

  it("an answer may be changed, and the questions after it are asked again", async () => {
    const { asked } = serve([
      () => json(200, { question: KIND, matching: 5, understood: UNDERSTOOD }),
      () => json(200, { question: MOOD, matching: 2, understood: UNDERSTOOD }),
      () => json(200, { question: MOOD, matching: 3, understood: UNDERSTOOD }),
    ]);
    mount();
    fireEvent.click(await screen.findByRole("tab", { name: /Guide me/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Movie/ }));
    await screen.findByText("What kind of evening?");

    fireEvent.click(screen.getByRole("button", { name: /Change the answer: Kind/ }));
    expect(screen.getByText("What are you in the mood for?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Game/ }));
    await waitFor(() => expect(asked).toHaveLength(3));
    expect(asked[2]).toEqual([{ topic: "kind", choices: [{ id: "game", label: "" }] }]);
    expect(await screen.findByText("3 titles fit")).toBeTruthy();
  });

  it("a question the assistant cannot ask is said, and asked again on demand", async () => {
    const { asked } = serve([
      () => json(200, { question: KIND, matching: 5, understood: UNDERSTOOD }),
      () => json(429, { code: "ai.rate_limited" }),
      () => json(200, { question: MOOD, matching: 2, understood: UNDERSTOOD }),
    ]);
    mount();
    fireEvent.click(await screen.findByRole("tab", { name: /Guide me/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Movie/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Too many requests/);
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(await screen.findByText("What kind of evening?")).toBeTruthy();
    expect(asked[2]).toEqual(asked[1]);
  });
});
