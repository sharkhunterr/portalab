import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 601: the wiki's administration — ticked pages published, archived or put back to draft together, each
// through its own route; an action only touches the ticked pages its row would offer it on.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import WikiAdmin from "../../../src/features/wiki/WikiAdmin";
import { json } from "../../support/fake-api";

const node = (id: string, title: string, status: string, children: unknown[] = []) => ({
  id,
  slug: id,
  title,
  status,
  children,
});

const TREE = [
  node("p1", "Bien démarrer", "published", [node("d1", "Brouillon", "draft")]),
  node("a1", "Ancienne", "archived"),
  node("d2", "Autre brouillon", "draft"),
];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/wiki/tree") return json(200, TREE);
    if (path === "/api/v1/admin/wiki/broken-links") return json(200, []);
    const match = /^\/api\/v1\/wiki\/pages\/([^/]+)\/(\w+)$/.exec(path);
    if (match && request.method === "POST") {
      if (failing.includes(match[1] ?? "")) {
        calls.push(`failed ${match[2]} ${match[1]}`);
        return json(409, { title: "No", status: 409, code: "wiki.conflict" });
      }
      calls.push(`${match[2]} ${match[1]}`);
      return json(200, {});
    }
    return json(200, {});
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <WikiAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (title: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${title} »` }));
const box = (title: string) =>
  screen.getByRole("checkbox", { name: `Select « ${title} »` }) as HTMLInputElement;

afterEach(cleanup);

describe("the wiki administration's bulk actions", () => {
  it("offers each state change to the ticked pages it fits", async () => {
    show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    expect(screen.getByText("4 selected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish · 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Archive · 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to draft · 1" })).toBeTruthy();
  });

  it("publishes only the ticked drafts, through each page's route", async () => {
    const calls = show();
    await tick("Brouillon");
    await tick("Bien démarrer");
    fireEvent.click(screen.getByRole("button", { name: "Publish · 1" }));
    await screen.findByText("1 page published");
    expect(calls).toEqual(["publish d1"]);
  });

  it("archives the published ones and puts the archived ones back to draft", async () => {
    const calls = show();
    await tick("Bien démarrer");
    await tick("Ancienne");
    fireEvent.click(screen.getByRole("button", { name: "Archive · 1" }));
    await screen.findByText("1 page archived");
    expect(calls).toEqual(["archive p1"]);
    await tick("Ancienne");
    fireEvent.click(screen.getByRole("button", { name: "Back to draft · 1" }));
    await screen.findByText("1 page back to draft");
    expect(calls).toEqual(["archive p1", "unpublish a1"]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["d1"]);
    await tick("Brouillon");
    await tick("Autre brouillon");
    fireEvent.click(screen.getByRole("button", { name: "Publish · 2" }));
    await screen.findByText("1 page published · 1 failed (still selected)");
    expect(calls).toEqual(["failed publish d1", "publish d2"]);
    expect(box("Brouillon").checked).toBe(true);
    expect(box("Autre brouillon").checked).toBe(false);
  });
});
