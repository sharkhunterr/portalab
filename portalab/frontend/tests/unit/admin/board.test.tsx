import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 671 — the administrators' dashboard: only what the role may read is asked for and shown, a failing
// block never hides the others, an action refused by the server says why.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { historyOf } from "../../../src/features/admin/board/api";
import BoardPage from "../../../src/features/admin/board/BoardPage";
import { sayPlay } from "../../../src/features/admin/board/History";
import { wordsOf } from "../../../src/features/admin/board/Waiting";
import { json } from "../../support/fake-api";

const PLAY = {
  key: "s:1",
  source: "server",
  id: null,
  title: "Dark",
  subtitle: null,
  episode: null,
  kind: "episode",
  state: "playing",
  position_s: 60,
  duration_s: 600,
  progress: 0.1,
  device: "TV",
  service: "Plex",
  user_id: "u1",
  member: "Sam",
  stoppable: true,
};

let asked: string[] = [];
let permissions: string[] = [];
let answers: Record<string, () => Response> = {};

beforeEach(() => {
  asked = [];
  answers = {};
  fake.handler = (request) => {
    const path = new URL(request.url).pathname.replace("/api/v1", "");
    asked.push(path);
    if (path === "/me/permissions") return json(200, { permissions, roles: [] });
    return answers[path]?.() ?? json(200, []);
  };
});

function open(at = "/admin/board") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <BoardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the administrators' dashboard", () => {
  it("shows a support role its tickets only, and asks nothing else of the server", async () => {
    permissions = ["tickets.manage"];
    answers["/support/tickets"] = () => json(200, { items: [], next_cursor: null });
    open();
    expect(await screen.findByRole("heading", { name: "Open tickets" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Members" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Play history" })).toBeNull();
    expect(asked.some((path) => path.startsWith("/admin/"))).toBe(false);
  });

  it("keeps the history from a role without the right, even by its address", async () => {
    permissions = [];
    open("/admin/board?tab=history");
    expect(await screen.findByText(/Nothing this dashboard shows/)).toBeInTheDocument();
    expect(asked).not.toContain("/admin/media/plays");
  });

  it("keeps a failing block to itself, and says why a play was not stopped", async () => {
    permissions = ["media.manage"];
    answers["/admin/media/playing"] = () => json(200, [PLAY]);
    answers["/admin/media/under-way"] = () => json(503, { code: "unavailable", title: "x", status: 503 });
    answers["/admin/media/requests"] = () => json(200, { items: [] });
    answers["/media/discovery/new"] = () => json(200, { shelf: "new", items: [], next_action: null });
    answers["/admin/media/playing/stop"] = () =>
      json(409, { code: "media.play_stop_refused", title: "refused", status: 409 });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Stop the play: Dark" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop the play" }));
    expect(await screen.findByText(/only stops a play with a Plex Pass/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop the play: Dark", hidden: true })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Unavailable|unavailable/).length).toBeGreaterThan(0));
  });

  it("says a play, a feedback and an address as one reads them", () => {
    expect(sayPlay({ title: "Lies", parent_title: "Dark", episode: "S01E02" })).toEqual({
      main: "Dark",
      sub: "S01E02 · Lies",
    });
    expect(sayPlay({ title: "Heat", parent_title: null, episode: null })).toEqual({
      main: "Heat",
      sub: null,
    });
    const words = { payload: { choice: "a", rating: 4, message: "Lovely, but slow." } };
    expect(wordsOf(words as unknown as Parameters<typeof wordsOf>[0])).toBe("Lovely, but slow.");
    expect(historyOf({ member: "u1", title: "Law & Order" })).toBe(
      "/admin/board?tab=history&period=all&member=u1&q=Law+%26+Order",
    );
  });
});
