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

import { EMPTY, span, toFilters } from "../../../src/features/mediacenter/app/LibraryView";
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
  it("turns a span of years into its ends, either one open, and keeps the rest", () => {
    expect(
      toFilters("movie", "year", { ...EMPTY, from: "1990", to: "1999", genre: "Drame", mine: true }),
    ).toEqual({
      sort: "year",
      kind: "movie",
      genre: "Drame",
      year_from: 1990,
      year_to: 1999,
      age: "mine",
    });
    expect(toFilters("", "added", { ...EMPTY, to: "1979", seen: "unseen" })).toEqual({
      sort: "added",
      year_to: 1979,
      seen: "unseen",
    });
    expect(toFilters("", "added", { ...EMPTY, from: "2015" })).toEqual({ sort: "added", year_from: 2015 });
  });
  it("puts the ends in order and reads the same year twice as that year", () => {
    expect(span({ from: "2005", to: "1990" })).toEqual({ from: 1990, to: 2005 });
    expect(toFilters("", "added", { ...EMPTY, from: "1994", to: "1994" })).toMatchObject({
      year_from: 1994,
      year_to: 1994,
    });
    expect(span({ from: "abc", to: "" })).toEqual({});
  });
  it("filters by platform for games only", () => {
    expect(toFilters("game", "added", { ...EMPTY, platform: "Super Nintendo" })).toEqual({
      sort: "added",
      kind: "game",
      platform: "Super Nintendo",
    });
    expect(toFilters("movie", "added", { ...EMPTY, platform: "Super Nintendo" })).toEqual({
      sort: "added",
      kind: "movie",
    });
  });
});
