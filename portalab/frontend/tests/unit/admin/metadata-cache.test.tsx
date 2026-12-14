import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Issue 625 — Settings › Media: the administrator chooses how the metadata services' answers are kept (long
// term by default); only the settings that way uses are shown, and the cache may be emptied.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { MetadataCacheSettings } from "../../../src/features/admin/media/MetadataCacheSettings";
import { json } from "../../support/fake-api";

const setting = (key: string, value: unknown, kind = "number") => ({
  key,
  description: key,
  sensitive: false,
  value,
  source: "default",
  default: value,
  kind,
});

function show(mode: string, calls: Array<{ method: string; path: string; body?: unknown }>) {
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    const body = request.method === "PUT" ? await request.json() : undefined;
    calls.push({ method: request.method, path, body });
    if (path === "/api/v1/admin/media/metadata-cache" && request.method === "GET")
      return json(200, {
        mode,
        stored: 312,
        bytes: 1_468_006,
        memory: 40,
        oldest: "2026-12-01T09:00:00Z",
        kinds: { saga: 12 },
      });
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    return json(200, {});
  };
  const settings = [
    setting("media.metadataCache.mode", mode, "choice"),
    setting("media.metadataCache.refreshHours", 24),
    setting("media.metadataCache.keepDays", 30),
  ];
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MetadataCacheSettings settings={settings as never} />
    </QueryClientProvider>,
  );
}

describe("the metadata cache's settings", () => {
  it("shows the way chosen, its settings and what is kept; another way is saved", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    show("long", calls);
    expect(screen.getByRole("radio", { name: /Long term/ })).toBeChecked();
    expect(screen.getByText("Recommended")).toBeInTheDocument();
    expect(screen.getByText("Refresh after (hours)")).toBeInTheDocument();
    expect(screen.getByText("Keep unopened answers (days)")).toBeInTheDocument();
    expect(await screen.findByText(/312 answers kept · 1.4 MB in the database/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Complete/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const put = calls.find((c) => c.method === "PUT")?.body as {
      changes: Array<{ key: string; value: unknown }>;
    };
    expect(put.changes[0]).toMatchObject({ key: "media.metadataCache.mode", value: "complete" });
  });

  it("in memory only, no days to keep; with no cache, nothing to set", () => {
    show("short", []);
    expect(screen.getByText("Refresh after (hours)")).toBeInTheDocument();
    expect(screen.queryByText("Keep unopened answers (days)")).toBeNull();
  });

  it("empties the cache once confirmed", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    vi.spyOn(globalThis, "confirm").mockReturnValue(true);
    show("off", calls);
    expect(screen.queryByText("Refresh after (hours)")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Empty the cache/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
  });
});
