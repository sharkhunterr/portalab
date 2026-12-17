import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 620: the phone app tells where a title stands (its journey, one step under the other), asks the
// assistant about it, and offers the assistant from every screen.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { DockAssistant, TitleJourney } from "../../../src/features/mediacenter/app/journey";
import { ShellSlotsProvider } from "../../../src/shell/slots/providers";
import { json } from "../../support/fake-api";

const WAITING = {
  kind: "movie",
  available: false,
  request: { state: "approved", requested_at: "2026-12-01T10:00:00Z" },
  manager: null,
  can_search: false,
  search: null,
  steps: [
    { key: "requested", status: "done", at: "2026-12-01T10:00:00Z", by: { me: false, name: "Noémie" } },
    { key: "approved", status: "done", detail: "done" },
    { key: "released", status: "waiting", detail: "waiting", cinema: "2026-12-15" },
    { key: "searched", status: "upcoming" },
    { key: "available", status: "upcoming" },
  ],
};

function show(node: React.ReactNode, journey: unknown, open = vi.fn(), available = true) {
  fake.handler = (request) =>
    new URL(request.url).pathname === "/api/v1/media/m-1/journey" ? json(200, journey) : json(404, {});
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ShellSlotsProvider value={{ ai: { available, open } }}>
        <MemoryRouter initialEntries={["/app/title/m-1"]}>{node}</MemoryRouter>
      </ShellSlotsProvider>
    </QueryClientProvider>,
  );
  return open;
}

describe("a title's journey in the app", () => {
  it("lists the steps, the one it is at marked, and asks the assistant about it", async () => {
    const open = show(<TitleJourney id="m-1" title="Dune" />, WAITING);
    expect(await screen.findByRole("heading", { name: /Where this title stands/ })).toBeTruthy();
    const steps = [...document.querySelectorAll(".mc-journey__step")];
    expect(steps.map((s) => s.getAttribute("data-status"))).toEqual([
      "done",
      "done",
      "waiting",
      "upcoming",
      "upcoming",
    ]);
    expect(steps[2]?.getAttribute("aria-current")).toBe("step");
    expect(steps[0]?.textContent).toContain("Noémie");
    fireEvent.click(screen.getByRole("button", { name: /Ask the assistant/ }));
    expect(open).toHaveBeenCalledWith({ route: "/app/title/m-1", question: expect.stringContaining("Dune") });
  });

  it("folds into one line once the title is here", async () => {
    const here = {
      ...WAITING,
      available: true,
      steps: WAITING.steps.map((s) => ({ ...s, status: "done", at: "2026-12-16T10:00:00Z" })),
    };
    show(<TitleJourney id="m-1" title="Dune" />, here);
    const more = await screen.findByRole("button", { name: /Journey/i });
    // the same header row folded or not: « Available », the toggle unfolding the steps under it
    expect(screen.getByRole("heading", { name: /Available/ })).toBeTruthy();
    const body = document.getElementById("mc-journey-body");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(body?.hasAttribute("inert")).toBe(true);
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(body?.hasAttribute("inert")).toBe(false);
    expect(document.querySelectorAll(".mc-journey__step")).toHaveLength(5);
    expect(screen.getByRole("heading", { name: /Available/ })).toBeTruthy();
    fireEvent.click(more);
    expect(body?.hasAttribute("inert")).toBe(true);
  });
});

describe("the assistant in the app", () => {
  it("opens the conversations from the tabs, on any screen", () => {
    const open = show(<DockAssistant />, WAITING);
    fireEvent.click(screen.getByRole("button", { name: "Ask the assistant" }));
    expect(open).toHaveBeenCalledWith({ route: "/app/title/m-1" });
  });

  it("is not there when no assistant answers", () => {
    show(<DockAssistant />, WAITING, vi.fn(), false);
    expect(screen.queryByRole("button", { name: "Ask the assistant" })).toBeNull();
  });
});
