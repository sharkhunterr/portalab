import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 638 — a banner announcement only has room for its first line: « Learn more » opens it whole in a
// dialog (every paragraph, as text), and when it carries a link, the banner says so and the dialog offers
// the way on to that page, with where it goes.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { AnnouncementBanner } from "../../../src/shell/status/AnnouncementBanner";
import type { AnnouncementBanner as Announcement } from "../../../src/shell/status/portalStatus";
import { json } from "../../support/fake-api";

const ANNOUNCEMENT: Announcement = {
  id: "0190f0a0-0000-7000-8000-00000000a638",
  title: "Portal available",
  body: "The portal is open to everyone.\nA second line of the first paragraph.\n\n<b>A second</b> paragraph.",
  link: "/news/launch",
  tone: "success",
  banner_until: null,
  dismissible: true,
  created_at: "2026-12-16T20:59:00Z",
};

function renderBanner(announcement: Announcement) {
  fake.handler = () => json(200, [announcement]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: "/", element: <AnnouncementBanner /> },
      { path: "/news/launch", element: <p>launch page</p> },
    ],
    { initialEntries: ["/"] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

afterEach(() => localStorage.clear());

describe("announcement banner", () => {
  it("opens the whole announcement instead of leaving for its link", async () => {
    const router = renderBanner(ANNOUNCEMENT);
    const more = await screen.findByRole("button", { name: /Learn more/ });
    expect(more.textContent).toContain("Leads on to a page"); // the link is announced on the banner
    expect(screen.getByText("The portal is open to everyone.")).toBeTruthy(); // first line only
    fireEvent.click(more);
    const dialog = await screen.findByRole("dialog", { name: "Portal available" });
    expect(router.state.location.pathname).toBe("/"); // still here
    expect(within(dialog).getByText(/A second line of the first paragraph/)).toBeTruthy();
    expect(within(dialog).getByText("<b>A second</b> paragraph.")).toBeTruthy(); // text, never markup
    expect(dialog.querySelector("b")).toBeNull();
    expect(within(dialog).getByText("/news/launch")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("link", { name: "Open the page" }));
    expect(router.state.location.pathname).toBe("/news/launch");
  });

  it("shows no link sign nor link button when the announcement has none", async () => {
    renderBanner({ ...ANNOUNCEMENT, link: null });
    const more = await screen.findByRole("button", { name: /Learn more/ });
    expect(more.textContent).not.toContain("Leads on to a page");
    fireEvent.click(more);
    const dialog = await screen.findByRole("dialog", { name: "Portal available" });
    expect(within(dialog).queryByRole("link")).toBeNull();
  });
});
