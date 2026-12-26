import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { json } from "../../support/fake-api";

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { ConfigEditor } from "../../../src/features/admin/ConfigEditor";
import { AREAS, placeOf, STATE, unitOf } from "../../../src/features/admin/settings/layout";

// Issue 669: the Configuration page, area by area and section by section — nothing out of sight.
const setting = (key: string, value: unknown, more: Record<string, unknown> = {}) => ({
  key,
  description: key,
  sensitive: false,
  value,
  default: value,
  source: "default",
  kind: typeof value === "boolean" ? "boolean" : typeof value === "number" ? "integer" : "string",
  scopes: ["global"],
  user_overridable: false,
  ...more,
});

const applied: Array<{ key: string; value: unknown }> = [];
function open(settings: unknown[], search = "") {
  window.history.replaceState(null, "", `/${search}`);
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/config/validate")) return json(200, { ok: true, diff: [], warnings: [], errors: [] });
    if (path.endsWith("/admin/config") && request.method === "PUT") {
      const body = (await request.json()) as { changes: Array<{ key: string; value: unknown }> };
      applied.push(...body.changes.map(({ key, value }) => ({ key, value })));
      return json(200, {});
    }
    if (path.endsWith("/admin/config")) return json(200, { settings, policies: [] });
    return json(200, {});
  };
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ConfigEditor />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  applied.length = 0;
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("the settings' places", () => {
  it("gives each setting one place, each area and section one name", () => {
    const keys = AREAS.flatMap((area) =>
      area.sections.flatMap((s) => [
        ...(s.keys ?? []),
        ...(s.more ?? []),
        ...(s.covers ?? []),
        ...(s.pages ?? []).flatMap((page) => page.covers ?? []),
      ]),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((key) => STATE.has(key))).toEqual([]);
    expect(new Set(AREAS.map((area) => area.key)).size).toBe(AREAS.length);
  });

  it("keeps the areas other pages lead to", () => {
    for (const key of ["media", "communication", "authentication", "general"])
      expect(AREAS.some((area) => area.key === key)).toBe(true);
    expect(placeOf("identity.oidc.enabled")?.area.key).toBe("authentication");
  });

  it("knows a number's unit from its name", () => {
    expect(unitOf("identity.sessionIdleMinutes")).toBe("minutes");
    expect(unitOf("privacy.retention.audit.days")).toBe("days");
    expect(unitOf("health.degradedLatencyMs")).toBe("ms");
    expect(unitOf("automations.maxSteps")).toBeUndefined();
  });
});

describe("the Configuration page", () => {
  // issue 667: a member's choice whose default is the administrator's was only found in the advanced mode
  it("has the trailers' default among the apps' settings, switched on there", async () => {
    open(
      [
        setting("media.apps.enabled", false),
        setting("media.apps.backgroundTrailers", false, {
          scopes: ["global", "user"],
          user_overridable: true,
        }),
      ],
      "?area=media",
    );
    const section = await screen.findByRole("region", { name: "Phone and TV apps" });
    const toggle = within(section).getByRole("switch", { name: "Trailers behind the titles' pages" });
    fireEvent.click(toggle);
    await waitFor(() => expect(applied).toEqual([{ key: "media.apps.backgroundTrailers", value: true }]));
  });

  it("says how many advanced settings a section has, and opens them", async () => {
    open([setting("media.player.enabled", true), setting("media.player.autoHoldSeconds", 60)], "?area=media");
    const more = await screen.findByRole("button", { name: "1 advanced setting" });
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("spinbutton")).toHaveValue(60);
    expect(screen.getByText("seconds")).toBeInTheDocument();
  });

  it("finds an advanced setting by its technical key, wherever it is", async () => {
    open([setting("media.player.enabled", true), setting("media.player.castBaseUrl", "")]);
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "castBaseUrl" } });
    expect(await screen.findByLabelText("Casting address")).toBeInTheDocument();
    expect(screen.getByText("Video player")).toBeInTheDocument();
  });

  it("lists what was changed, with its default and the way back", async () => {
    open([setting("media.player.enabled", false, { default: true, source: "global" })]);
    fireEvent.click(await screen.findByRole("button", { name: /Changed settings/ }));
    expect(screen.getByText("Default: On")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Restore/ }));
    await waitFor(() => expect(applied).toEqual([{ key: "media.player.enabled", value: null }]));
  });

  it("shows a setting no place was given yet, never hides it", async () => {
    open([setting("plugin_demo.size", 3)]);
    expect(await screen.findByRole("region", { name: "Other settings" })).toBeInTheDocument();
  });

  it("leads to the page which edits a setting better, and leaves out what is only remembered", async () => {
    open(
      [setting("games.config", {}, { kind: "json" }), setting("shell.onboarding.welcomedAt", null)],
      "?area=engagement",
    );
    expect(await screen.findByRole("link", { name: /Games/ })).toHaveAttribute("href", "/admin/games");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "welcomedAt" } });
    expect(await screen.findByText("No setting matches.")).toBeInTheDocument();
  });
});

describe("the settings' controls", () => {
  it("edits a list value by value, never as JSON", async () => {
    open(
      [
        setting("security.egress.enabled", true),
        setting("security.egress.hosts", ["a.example"], { kind: "list", items: "string" }),
      ],
      "?area=security",
    );
    const field = await screen.findByLabelText("Extra allowed hosts", { selector: "input" });
    fireEvent.change(field, { target: { value: "b.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(applied).toEqual([{ key: "security.egress.hosts", value: ["a.example", "b.example"] }]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove a.example" }));
    await waitFor(() => expect(applied.at(-1)).toEqual({ key: "security.egress.hosts", value: [] }));
  });

  it("offers the values of a text which only takes a few", async () => {
    open([setting("media.requests.period", "week")], "?area=media");
    const select = await screen.findByRole("combobox");
    fireEvent.change(select, { target: { value: "month" } });
    await waitFor(() => expect(applied).toEqual([{ key: "media.requests.period", value: "month" }]));
  });

  it("keeps a value it does not know when another is ticked", async () => {
    open(
      [
        setting("economy.leaderboards.metrics", ["xp", "custom"], { kind: "list", items: "string" }),
        setting("economy.leaderboards.includeCoins", false),
      ],
      "?area=engagement",
    );
    fireEvent.click(await screen.findByRole("checkbox", { name: "Level" }));
    await waitFor(() => expect(applied[0]?.value).toEqual(["xp", "level", "custom"]));
  });

  it("empties a number which may be, and never saves 0 for it", async () => {
    open(
      [
        setting("privacy.retention.audit.days", 30, { nullable: true }),
        setting("privacy.retention.auditMonths", 24),
      ],
      "?area=security",
    );
    const [days, months] = (await screen.findAllByRole("spinbutton")) as HTMLInputElement[];
    fireEvent.change(months as HTMLInputElement, { target: { value: "" } });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.change(days as HTMLInputElement, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(applied).toEqual([{ key: "privacy.retention.audit.days", value: null }]));
  });

  it("edits the password's lengths as two numbers", async () => {
    open(
      [setting("identity.passwordPolicy", { min_length: 12, max_length: 256 }, { kind: "json" })],
      "?area=authentication",
    );
    fireEvent.change(await screen.findByLabelText("At least (characters)"), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(applied[0]?.value).toEqual({ min_length: 14, max_length: 256 }));
  });
});
