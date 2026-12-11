import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 597: the administrator deletes an article (a published one is archived first, an archived one needs
// the server's confirmation) and sees the articles as cards or as a list.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { NewsAdmin } from "../../src/features/news/NewsAdmin";
import { json } from "../support/fake-api";

function article(id: string, title: string, status: string) {
  return {
    id,
    slug: id,
    title,
    status,
    summary: "",
    body_markdown: "",
    category_id: null,
    published_at: status === "draft" ? null : "2026-12-01T10:00:00Z",
    publish_at: null,
    featured_from: null,
    featured_until: null,
    emailed_at: null,
    translations: {},
  };
}

function show(articles: ReturnType<typeof article>[]) {
  const calls: string[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/api/v1/admin/news/articles" && request.method === "GET") return json(200, articles);
    if (path.endsWith("/lifecycle/archive")) {
      calls.push(`archive ${path.split("/")[6]}`);
      return json(200, {});
    }
    if (path.endsWith("/delete")) {
      const id = path.split("/")[6];
      const body = (await request.json()) as { confirmation: string | null };
      const target = articles.find((a) => a.id === id);
      if (target?.status === "archived" && !body.confirmation) {
        calls.push(`asked ${id}`);
        return json(428, {
          title: "Confirm",
          status: 428,
          code: "authz.confirmation_required",
          confirmation: "c-1",
        });
      }
      calls.push(`delete ${id} ${body.confirmation ?? "-"}`);
      return new Response(null, { status: 204 });
    }
    return json(200, []);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <NewsAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

async function remove(title: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Delete: ${title}` }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

describe("deleting news", () => {
  beforeEach(() => window.localStorage.clear());

  it("deletes a draft once confirmed in the dialog", async () => {
    const calls = show([article("a1", "Brouillon", "draft")]);
    await remove("Brouillon");
    expect(calls).toEqual(["delete a1 -"]);
  });

  it("archives a published article, then deletes it", async () => {
    const calls = show([article("a2", "En ligne", "published")]);
    await remove("En ligne");
    expect(calls).toEqual(["archive a2", "delete a2 -"]);
  });

  it("passes the server's confirmation for an archived article", async () => {
    const calls = show([article("a3", "Ancienne", "archived")]);
    await remove("Ancienne");
    expect(calls).toEqual(["asked a3", "delete a3 c-1"]);
  });

  it("changes nothing when the dialog is cancelled", async () => {
    const calls = show([article("a4", "Gardée", "draft")]);
    fireEvent.click(await screen.findByRole("button", { name: "Delete: Gardée" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });
});

describe("the articles' display", () => {
  beforeEach(() => window.localStorage.clear());

  it("shows cards by default, a list on demand, and remembers it", async () => {
    show([article("b1", "Première", "published"), article("b2", "Seconde", "draft")]);
    await screen.findByText("Première");
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Seconde")).toBeTruthy();
    expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe("true");
    expect(window.localStorage.getItem("portalab.news.admin.layout")).toBe("list");
  });
});
