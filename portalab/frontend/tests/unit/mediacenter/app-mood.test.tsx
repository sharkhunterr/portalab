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

function serve(available: boolean, answer: (wish: string) => Response) {
  const wishes: string[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/v1/me/media/mood") return json(404, {});
    if (request.method === "GET") return json(200, { available });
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
      json(200, {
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
    let answer = (_: string) =>
      json(200, { understood: { ...UNDERSTOOD, kind: null, genres: [] }, items: [] });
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
  });
});
