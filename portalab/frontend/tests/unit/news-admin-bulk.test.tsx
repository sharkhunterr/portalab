import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 600: the compact list — tick articles, act on them together; each action only touches the ticked
// articles it applies to, through each article's own route, and says what it did and what failed.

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

function article(id: string, title: string, status: string, featured = false, edition: string | null = null) {
  return {
    edition_id: edition,
    id,
    slug: id,
    title,
    status,
    summary: "",
    body_md: "",
    category_id: null,
    published_at: status === "draft" ? null : "2026-12-01T10:00:00Z",
    publish_at: null,
    featured_from: featured ? "2026-12-01T10:00:00Z" : null,
    featured_until: null,
    emailed_at: null,
    reads: 3,
    translations: {},
  };
}

function show(articles: ReturnType<typeof article>[], failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/admin/news/articles" && request.method === "GET") return json(200, articles);
    const parts = path.split("/"); // /api/v1/admin/news/articles/{id}/...
    const id = parts[6] ?? "";
    if (request.method === "POST" && id) {
      const what = parts.slice(7).join("/");
      if (failing.includes(id)) {
        calls.push(`failed ${what} ${id}`);
        return json(409, { title: "No", status: 409, code: "news.conflict" });
      }
      if (what === "delete") {
        const body = (await request.json()) as { confirmation: string | null; with_letter?: boolean };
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
        calls.push(`delete ${id} ${body.confirmation ?? "-"}${body.with_letter ? " +letter" : ""}`);
        return new Response(null, { status: 204 });
      }
      calls.push(`${what} ${id}`);
      return json(200, {});
    }
    return json(200, []);
  };
  window.localStorage.setItem("portalab.news.admin.layout", "list");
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

const tick = async (title: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${title} »` }));

describe("the compact list's bulk actions", () => {
  beforeEach(() => window.localStorage.clear());

  it("archives only the ticked articles that are published", async () => {
    const calls = show([
      article("p1", "En ligne", "published"),
      article("d1", "Brouillon", "draft"),
      article("p2", "Pas cochée", "published"),
    ]);
    await tick("En ligne");
    await tick("Brouillon");
    expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Archive · 1" }));
    await screen.findByText("1 article archived");
    expect(calls).toEqual(["lifecycle/archive p1"]);
  });

  it("publishes, features and unfeatures what fits", async () => {
    const calls = show([article("d1", "Brouillon", "draft"), article("p1", "Une", "published", true)]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    expect((screen.getByRole("button", { name: "Publish · 1" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Restore · 0" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Unfeature · 1" }));
    await screen.findByText("1 article no longer featured");
    expect(calls).toEqual(["unfeature p1"]);
  });

  it("deletes the whole selection once confirmed — a published one archived first, an archived one confirmed", async () => {
    const calls = show([
      article("d1", "Brouillon", "draft"),
      article("p1", "En ligne", "published"),
      article("a1", "Ancienne", "archived"),
    ]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete · 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete 3 articles?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
    await screen.findByText("3 articles deleted");
    expect(calls).toEqual([
      "delete d1 -",
      "lifecycle/archive p1",
      "delete p1 -",
      "asked a1",
      "delete a1 c-1",
    ]);
  });

  it("offers to delete a newsletter article's letter too, only when one is ticked (issue 605)", async () => {
    const calls = show([
      article("d1", "Brouillon", "draft"),
      article("n1", "Lettre de la semaine", "draft", false, "e1"),
    ]);
    await tick("Brouillon");
    fireEvent.click(screen.getByRole("button", { name: "Delete · 1" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("checkbox")).toBeNull(); // no newsletter in the selection
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await tick("Lettre de la semaine");
    fireEvent.click(screen.getByRole("button", { name: "Delete · 2" }));
    dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Delete these articles' newsletters too" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
    await screen.findByText("2 articles deleted");
    expect(calls).toEqual(["delete d1 -", "delete n1 - +letter"]); // only an article with a letter asks it
  });

  it("changes nothing when the deletion is cancelled", async () => {
    const calls = show([article("d1", "Brouillon", "draft")]);
    await tick("Brouillon");
    fireEvent.click(screen.getByRole("button", { name: "Delete · 1" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show([article("p1", "Bloquée", "published"), article("p2", "Passe", "published")], ["p1"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive · 2" }));
    await screen.findByText("1 article archived · 1 failed (still selected)");
    expect(calls).toEqual(["failed lifecycle/archive p1", "lifecycle/archive p2"]);
    expect((screen.getByRole("checkbox", { name: "Select « Bloquée »" }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("checkbox", { name: "Select « Passe »" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });
});
