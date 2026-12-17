import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// A live announcement is corrected from the history: its banner's wording, link, kind and end.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import AnnouncementsAdmin from "../../../src/features/admin/communication/AnnouncementsAdmin";
import { json } from "../../support/fake-api";

const ROW = {
  id: "a-1",
  title: "Portal movng",
  body: "Soon",
  link: "/news",
  tone: "info",
  channels: ["banner"],
  banner: true,
  banner_until: null,
  dismissible: true,
  recipients: 0,
  created_at: "2026-12-01T10:00:00Z",
  ended_at: null,
};

describe("correcting an announcement", () => {
  it("edits a live banner under its line and sends only what the form holds", async () => {
    const sent: unknown[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/admin/announcements" && request.method === "GET") return json(200, [ROW]);
      if (path === "/api/v1/admin/announcements/a-1" && request.method === "PATCH") {
        sent.push(await request.json());
        return json(200, { ...ROW, title: "Portal moving" });
      }
      if (path === "/api/v1/admin/notifications/status")
        return json(200, { email_enabled: false, deliveries: [] });
      return json(200, []);
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/admin/announcements"]}>
          <AnnouncementsAdmin />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const line = (await screen.findByText("Portal movng")).closest("li") as HTMLElement;
    fireEvent.click(within(line).getByRole("button", { name: "Edit" }));
    const form = line.querySelector("form") as HTMLFormElement;
    const title = within(form).getByLabelText(/^Title/) as HTMLInputElement;
    expect(title.value).toBe("Portal movng");
    fireEvent.change(title, { target: { value: "Portal moving" } });
    fireEvent.change(within(form).getByLabelText("Kind of announcement"), { target: { value: "warning" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save the changes" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      title: "Portal moving",
      body: "Soon",
      link: "/news",
      tone: "warning",
      banner_until: null,
      dismissible: true,
    });
    await waitFor(() => expect(line.querySelector("form")).toBeNull());
  });
});
