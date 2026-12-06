import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 548: the phone app's « report a problem » sheet sends a ticket of the media type, about the title.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { toFilters } from "../../../src/features/mediacenter/app/LibraryView";
import { ReportSheet } from "../../../src/features/mediacenter/app/ReportSheet";
import { json } from "../../support/fake-api";

const MEDIA_TYPE = { key: "media_issue", label: "Problem with a media", media: true, fields: [] };

function show(types: unknown[]) {
  const sent: Array<Record<string, unknown>> = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/v1/tickets/types") return json(200, types);
    if (url.pathname === "/api/v1/tickets" && request.method === "POST") {
      sent.push((await request.json()) as Record<string, unknown>);
      return json(201, { id: "t-1", reference: "TCK-0042" });
    }
    return json(200, []);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReportSheet
          objectId="m-1"
          title="Alien"
          poster="/poster.jpg"
          facts="1979 · Film"
          onClose={onClose}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { sent, onClose };
}

describe("the app's report sheet", () => {
  it("sends a ticket of the media type tied to the title, then shows its reference", async () => {
    const { sent } = show([{ key: "bug", label: "Bug", media: false, fields: [] }, MEDIA_TYPE]);
    const send = (await screen.findByRole("button", { name: /Send the report/ })) as HTMLButtonElement;
    expect(send.disabled).toBe(true); // what is wrong first
    fireEvent.click(screen.getByRole("button", { name: "Sound" }));
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ type_key: "media_issue", media_id: "m-1", priority: "normal" });
    expect(String(sent[0]?.title)).toContain("Alien");
    expect(await screen.findByText("TCK-0042")).toBeTruthy();
  });

  it("says so when the support takes no media reports", async () => {
    show([{ key: "bug", label: "Bug", media: false, fields: [] }]);
    expect(await screen.findByText(/does not take media reports/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send the report/ })).toBeNull();
  });

  it("closes with Escape", async () => {
    const { onClose } = show([MEDIA_TYPE]);
    await screen.findByRole("button", { name: /Send the report/ });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("the library's filters", () => {
  const none = { genre: "", decade: "", seen: "" as const, availability: "" as const, mine: false };
  it("turns a decade into a span of years and keeps the rest", () => {
    expect(toFilters("movie", "year", { ...none, decade: "1990", genre: "Drame", mine: true })).toEqual({
      sort: "year",
      kind: "movie",
      genre: "Drame",
      year_from: 1990,
      year_to: 1999,
      age: "mine",
    });
  });
  it("reads « older » as up to 1979 and leaves out what is not set", () => {
    expect(toFilters("", "added", { ...none, decade: "older", seen: "unseen" })).toEqual({
      sort: "added",
      year_to: 1979,
      seen: "unseen",
    });
  });
});
