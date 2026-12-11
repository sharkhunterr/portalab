import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the news desk's external sources — as a compact list, ticked sources are read now or removed
// together, each through its own route; removing asks once for the whole selection.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { SourcesPanel } from "../../../src/features/news/NewsSources";
import { json } from "../../support/fake-api";

const source = (id: string, name: string) => ({
  id,
  name,
  url: `https://${id}.example/feed`,
  kind: "rss",
  status: "ok",
  enabled: true,
  items: 3,
  category_id: null,
  include_words: [],
  exclude_words: [],
  refresh_minutes: 60,
  last_error: null,
  last_run_at: "2026-12-11T08:00:00Z",
  next_run_at: null,
  site_url: null,
});

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/admin/news/sources/items") return json(200, { items: [] });
    if (path === "/api/v1/admin/news/sources")
      return json(200, {
        items: [source("s1", "Écran Large"), source("s2", "Gamekult"), source("s3", "Numerama")],
      });
    if (path === "/api/v1/admin/config") return json(200, { settings: [] });
    const match = /^\/api\/v1\/admin\/news\/sources\/([^/]+)(\/refresh)?$/.exec(path);
    if (match && (request.method === "POST" || request.method === "DELETE")) {
      const what = request.method === "DELETE" ? "delete" : "refresh";
      if (failing.includes(match[1] ?? "")) {
        calls.push(`failed ${what} ${match[1]}`);
        return json(502, { title: "No", status: 502, code: "news.source_unreachable" });
      }
      calls.push(`${what} ${match[1]}`);
      return what === "delete" ? new Response(null, { status: 204 }) : json(200, { added: 0, status: "ok" });
    }
    return json(200, []);
  };
  window.localStorage.setItem("portalab.news.sources.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SourcesPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("the external sources' bulk actions", () => {
  it("reads the ticked sources now, one after the other", async () => {
    const calls = show();
    await tick("Écran Large");
    await tick("Numerama");
    fireEvent.click(screen.getByRole("button", { name: "Read now · 2" }));
    await screen.findByText("2 sources read");
    expect(calls).toEqual(["refresh s1", "refresh s3"]);
  });

  it("removes the ticked sources once confirmed, and nothing when cancelled", async () => {
    const calls = show();
    await tick("Gamekult");
    fireEvent.click(screen.getByRole("button", { name: "Delete · 1" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete · 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove 1 source?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove for good" }));
    await screen.findByText("1 source removed");
    expect(calls).toEqual(["delete s2"]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["s1"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Read now · 3" }));
    await screen.findByText("2 sources read · 1 failed (still selected)");
    expect(calls).toEqual(["failed refresh s1", "refresh s2", "refresh s3"]);
    const box = (name: string) =>
      screen.getByRole("checkbox", { name: `Select « ${name} »` }) as HTMLInputElement;
    expect(box("Écran Large").checked).toBe(true);
    expect(box("Gamekult").checked).toBe(false);
  });

  it("keeps the cards by default", async () => {
    show();
    window.localStorage.clear();
    cleanup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <SourcesPanel />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Gamekult")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Cards" }).getAttribute("aria-pressed")).toBe("true");
  });
});
