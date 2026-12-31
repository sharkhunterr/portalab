import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 620: a title's page reports a problem once — among its actions, under « Play », with a warning sign —
// not again in the bar at its top.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { TitlePage } from "../../../src/features/mediacenter/app/TitlePage";
import { json } from "../../support/fake-api";

afterEach(cleanup);

const REASON = {
  kind: "movie",
  title: "Borderlands",
  rule: "Unwatched requests",
  manual: false,
  unread: true,
  checked: false,
  matches: null,
  groups: [
    {
      joined: null,
      conditions: [
        { field: "added", test: "before", joined: null, label: null, value: null, days: 120, against: null },
        {
          field: "requested",
          test: "equals",
          joined: "and",
          label: null,
          value: true,
          days: null,
          against: null,
        },
      ].map((c) => ({ ...c, actual: null, met: null })),
    },
  ],
  ways: [],
  watching: "no",
};

describe("a title's page", () => {
  it("offers to report a problem once, among its actions", async () => {
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/m-1")
        return json(200, {
          id: "m-1",
          kind: "movie",
          title: "Alien",
          year: 1979,
          available: true,
          fields: {},
          sources: [],
          parent_id: null,
        });
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/title/m-1"]}>
          <Routes>
            <Route path="/app/title/:id" element={<TitlePage scrolled={false} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const actions = await screen.findByRole("group", { name: /Alien/ });
    expect(within(actions).getByRole("button", { name: "Report" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /report/i })).toHaveLength(1);
  });

  it("shows my review as a card, edits it on demand, and the members' reviews below", async () => {
    let mine: Record<string, unknown> | null = {
      author_id: "u-me",
      author: "Me",
      mine: true,
      rating: 5,
      comment: "Gripping",
      at: new Date(Date.now() - 3600_000).toISOString(),
    };
    const sent: unknown[] = [];
    fake.handler = async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/m-2")
        return json(200, {
          id: "m-2",
          kind: "audiobook",
          title: "The sea of sorrows",
          year: 2018,
          available: true,
          fields: {},
          sources: [],
          parent_id: null,
        });
      if (url.pathname === "/api/v1/media/m-2/reviews/mine" && request.method === "PUT") {
        const body = (await request.json()) as { rating: number; comment?: string };
        sent.push(body);
        mine = { ...mine, rating: body.rating, comment: body.comment ?? null };
      }
      if (url.pathname.startsWith("/api/v1/media/m-2/reviews"))
        return json(200, {
          object_id: "m-2",
          reviewable: true,
          can_review: true,
          count: 3,
          average: 4,
          mine,
          items: [
            {
              author_id: "u-2",
              author: "Chloé",
              mine: false,
              rating: 4,
              comment: "Great voices",
              at: new Date().toISOString(),
            },
            {
              author_id: null,
              author: null,
              mine: false,
              rating: 3,
              comment: null,
              at: new Date().toISOString(),
            },
          ],
        });
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/title/m-2"]}>
          <Routes>
            <Route path="/app/title/:id" element={<TitlePage scrolled={false} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "Reviews" }));
    // mine: a card, no form left open
    const card = await screen.findByRole("article", { name: "Your review" });
    expect(within(card).getByText("Gripping")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    // the average, and the members' reviews (an anonymous one included)
    expect(screen.getByText("3 reviews")).toBeTruthy();
    const others = screen.getByRole("region", { name: "Members' reviews" });
    expect(within(others).getByText("Chloé")).toBeTruthy();
    expect(within(others).getByText("Great voices")).toBeTruthy();
    expect(within(others).getByText("Anonymous")).toBeTruthy();
    // edit: the form, filled with mine; sent, back to the card
    fireEvent.click(within(card).getByRole("button", { name: "Edit" }));
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.value).toBe("Gripping");
    fireEvent.click(screen.getByRole("button", { name: "4 stars" }));
    fireEvent.change(box, { target: { value: "Gripping, a bit long" } });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(await screen.findByText("Gripping, a bit long")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(sent).toEqual([{ rating: 4, comment: "Gripping, a bit long" }]);
  });

  it("casts an audio drama's narrators, its authors below, and keeps the about short", async () => {
    const narrators = [
      "Arnaud Arbessier",
      "Jean-François Aupied",
      "Jérémie Bedrune",
      "Serge Biavan",
      "Nathalie Bleynie",
    ];
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/m-3")
        return json(200, {
          id: "m-3",
          kind: "audiobook",
          title: "The sea of sorrows",
          year: 2018,
          available: true,
          fields: {},
          sources: [],
          parent_id: null,
        });
      if (url.pathname === "/api/v1/media/m-3/sections/info")
        return json(200, { name: "info", data: { narrators, authors: ["Dirk Maggs", "James A. Moore"] } });
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/title/m-3"]}>
          <Routes>
            <Route path="/app/title/:id" element={<TitlePage scrolled={false} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // about: the first three, the rest counted
    expect(await screen.findByText("+2")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Cast" }));
    for (const name of narrators) expect(screen.getByRole("button", { name })).toBeTruthy();
    // each narrator's face, as their page shows it; the user icon when there is none
    const lead = narrators[0] as string;
    const first = screen.getByRole("button", { name: lead });
    const face = first.querySelector("img") as HTMLImageElement;
    expect(face.getAttribute("src")).toBe(
      `/api/v1/media/person/portrait/of?name=${encodeURIComponent(lead)}`,
    );
    fireEvent.error(face);
    expect(first.querySelector("img")).toBeNull();
    // the authors in one row
    const row = screen.getByText("Authors").closest("div") as HTMLElement;
    expect(within(row).getByRole("button", { name: "Dirk Maggs" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "James A. Moore" })).toBeTruthy();
  });

  it("says when the library's cleanup deletes it, by which rule, and offers to buy a rescue", async () => {
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/m-3")
        return json(200, {
          id: "m-3",
          kind: "movie",
          title: "Borderlands",
          year: 2024,
          available: true,
          fields: {},
          sources: [],
          parent_id: null,
        });
      if (url.pathname === "/api/v1/media/m-3/leaving")
        return json(200, {
          configured: true,
          leaving: [
            {
              kind: "movie",
              title: "Borderlands",
              collection: "Unwatched requests",
              added_at: "2026-12-01T00:00:00Z",
              delete_at: null,
              size: null,
            },
          ],
          delete_at: null,
          saved: null,
          credits: 0,
        });
      if (url.pathname === "/api/v1/media/m-3/leaving/why") return json(200, { reasons: [REASON] });
      if (url.pathname.endsWith("/collection")) return json(200, null);
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/title/m-3"]}>
          <Routes>
            <Route path="/app/title/:id" element={<TitlePage scrolled={false} />} />
            <Route path="/app/shop" element={<p>the shop</p>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // the journey's folding row: « Save » unfolds, under it, why and how
    const notice = await screen.findByRole("region", { name: "Leaving soon" });
    expect(within(notice).getByText("Leaving soon")).toBeTruthy();
    const toggle = within(notice).getByRole("button", { name: "Save" });
    const body = document.getElementById("mc-leaving-body");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(body?.hasAttribute("inert")).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(body?.hasAttribute("inert")).toBe(false);
    expect(within(notice).getByText(/Unwatched requests/)).toBeTruthy();
    // issue 677: the rule's conditions, and that watching it would change nothing
    expect(await within(notice).findByText("A member requested it")).toBeTruthy();
    expect(within(notice).getByText("In the library for more than 120 days")).toBeTruthy();
    expect(within(notice).getByText(/Watching it is not enough/)).toBeTruthy();
    expect(within(notice).queryByRole("button", { name: "Watch" })).toBeNull();
    expect(within(notice).getByText("No rescue")).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: "Buy a rescue" }));
    expect(await screen.findByText("the shop")).toBeTruthy();
  });
});
