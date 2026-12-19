import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// Issue 584 — the portal's communication policy (defaults, required, forbidden, locked, default digest) and a
// member's communication on their admin card (what applies and where it comes from); accessible.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import {
  CommunicationPolicy,
  modeOf,
  type PolicyCategory,
  withMode,
} from "../../../src/features/admin/communication/CommunicationPolicy";
import { MemberCommunication } from "../../../src/features/admin/members/MemberCommunication";
import { json } from "../../support/fake-api";

const MEDIA: PolicyCategory = {
  key: "media.available",
  label_key: "Media available",
  declared: { default_channels: ["portal"], mandatory_channels: [], user_mutable: true },
  policy: { mandatory_channels: [], disabled_channels: [], locked: false, default_channels: null },
};
const SECURITY: PolicyCategory = {
  key: "account.security",
  label_key: "Account security",
  declared: { default_channels: ["portal", "email"], mandatory_channels: ["portal"], user_mutable: false },
  policy: { mandatory_channels: [], disabled_channels: [], locked: false, default_channels: null },
};

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <main>{children}</main>
    </QueryClientProvider>
  );
}

describe("communication policy", () => {
  it("reads and changes one channel's mode, defaults kept null while they are the category's", () => {
    expect(modeOf(MEDIA, "portal")).toBe("on");
    expect(modeOf(MEDIA, "email")).toBe("off");
    expect(modeOf(SECURITY, "portal")).toBe("always");
    const on = withMode(MEDIA, "email", "on");
    expect(on.default_channels).toEqual(["portal", "email"]);
    expect(withMode({ ...MEDIA, policy: on }, "email", "off").default_channels).toBeNull();
    const required = withMode(MEDIA, "email", "required");
    expect(required.mandatory_channels).toEqual(["email"]);
    expect(withMode({ ...MEDIA, policy: required }, "email", "forbidden")).toMatchObject({
      mandatory_channels: [],
      disabled_channels: ["email"],
    });
  });

  it("lets the administrator set a default, lock a kind and the digest", async () => {
    const puts: Array<{ path: string; body: unknown }> = [];
    fake.handler = async (request) => {
      const url = new URL(request.url);
      if (request.method === "PUT") {
        puts.push({ path: url.pathname, body: await request.json() });
        return json(200, {});
      }
      return json(200, { categories: [MEDIA, SECURITY], digest: "off" });
    };
    const { container } = render(withClient(<CommunicationPolicy />));
    expect(await screen.findByRole("heading", { name: "Communication policy" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Media available — By e-mail"), { target: { value: "on" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Media available — Locked/ }));
    expect(screen.getByRole("checkbox", { name: /Account security — Locked/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/E-mail digest by default/), { target: { value: "weekly" } });
    await waitFor(() => expect(puts).toHaveLength(3));
    expect(puts[0]).toEqual({
      path: "/api/v1/admin/notifications/categories/media.available",
      body: {
        mandatory_channels: [],
        disabled_channels: [],
        locked: false,
        default_channels: ["portal", "email"],
      },
    });
    expect(puts[1]?.body).toMatchObject({ locked: true });
    expect(puts[2]).toEqual({ path: "/api/v1/admin/notifications/digest", body: { mode: "weekly" } });
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });

  it("shows an outage and its e-mail twin as one line, and marks a reserved kind", async () => {
    const HEALTH: PolicyCategory = { ...MEDIA, key: "system.health", label_key: "Outages" };
    const HEALTH_EMAIL: PolicyCategory = {
      ...HEALTH,
      key: "system.health_email",
      label_key: "Outages (e-mail)",
      declared: { ...HEALTH.declared, default_channels: ["portal", "email"] },
    };
    const OPERATIONS: PolicyCategory = {
      ...HEALTH,
      key: "system.operations",
      label_key: "Portal",
      restricted: true,
    };
    const puts: Array<{ path: string; body: unknown }> = [];
    fake.handler = async (request) => {
      if (request.method === "PUT") {
        puts.push({ path: new URL(request.url).pathname, body: await request.json() });
        return json(200, {});
      }
      return json(200, { categories: [HEALTH, HEALTH_EMAIL, OPERATIONS], digest: "off" });
    };
    render(withClient(<CommunicationPolicy />));
    expect(await screen.findByText("Outages")).toBeInTheDocument();
    expect(screen.queryByText("Outages (e-mail)")).toBeNull();
    // the e-mail shown is the twin's (on by default), not the outage's own (off)
    expect(screen.getByLabelText("Outages — By e-mail")).toHaveValue("on");
    fireEvent.change(screen.getByLabelText("Outages — By e-mail"), { target: { value: "off" } });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]?.path).toBe("/api/v1/admin/notifications/categories/system.health_email");
    // the rest goes to both, one after the other
    fireEvent.click(screen.getByRole("checkbox", { name: /Outages — Locked/ }));
    await waitFor(() => expect(puts).toHaveLength(3));
    expect(puts.slice(1).map((p) => p.path)).toEqual([
      "/api/v1/admin/notifications/categories/system.health",
      "/api/v1/admin/notifications/categories/system.health_email",
    ]);
    expect(screen.getByText("Administrators only")).toBeInTheDocument();
  });
});

describe("a member's communication", () => {
  it("shows what applies, the member's own choices and whether e-mails reach them", async () => {
    const sent: Array<{ method: string; body: unknown }> = [];
    fake.handler = async (request) => {
      if (request.method !== "GET") {
        sent.push({ method: request.method, body: request.method === "PUT" ? await request.json() : null });
      }
      return json(200, {
        categories: [
          {
            key: "media.available",
            label_key: "Media available",
            channels: {
              portal: { enabled: true, source: "default" },
              email: { enabled: false, source: "member" },
            },
          },
          {
            key: "account.security",
            label_key: "Account security",
            channels: {
              portal: { enabled: true, source: "mandatory" },
              email: { enabled: true, source: "locked" },
            },
          },
        ],
        digest: { mode: "weekly", own: false, portal: "weekly" },
        has_email: false,
        email_enabled: true,
        changed: 1,
      });
    };
    const { container } = render(withClient(<MemberCommunication userId="u1" />));
    expect(await screen.findByText("No e-mail address: no e-mail")).toBeInTheDocument();
    expect(screen.getByText("1 setting")).toBeInTheDocument();
    expect(screen.getByText("Their choice")).toBeInTheDocument();
    expect(screen.getByText("Locked by the portal")).toBeInTheDocument();
    // the admin may switch a free channel (not a required or locked one), the digest, or reset
    const free = screen.getByRole("checkbox", { name: "Media available — By e-mail" });
    expect(free).not.toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Account security — By e-mail" })).toBeDisabled();
    fireEvent.click(free);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ method: "PUT", body: { preferences: { "media.available": { email: true } } } });
    fireEvent.change(screen.getByLabelText(/^E-mail digest/), { target: { value: "daily" } });
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.body).toEqual({ digest: "daily" });
    fireEvent.click(screen.getByRole("button", { name: "Put the portal's settings back" }));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]?.method).toBe("DELETE");
    fireEvent.click(screen.getByRole("button", { name: "Only their changes" }));
    expect(screen.queryByText("Account security")).toBeNull();
    expect(screen.getByText("Media available")).toBeInTheDocument();
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
