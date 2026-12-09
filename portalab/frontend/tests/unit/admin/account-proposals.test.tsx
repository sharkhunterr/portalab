import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";

// Issue 578 — members proposed from the services' accounts: grouped across services (e-mail, then user
// name, then name), edited, applied with the existing endpoints; « Advanced » opens the manual screen.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import type { AccountsOverview, ServiceAccount } from "../../../src/features/admin/members/accounts";
import { formerAccounts, propose } from "../../../src/features/admin/members/proposals";
import { ServiceAccountsPanel } from "../../../src/features/admin/members/ServiceAccountsPanel";
import { json } from "../../support/fake-api";

const account = (external_id: string, over: Partial<ServiceAccount> = {}): ServiceAccount => ({
  external_id,
  username: null,
  display_name: null,
  email: null,
  linked_user_id: null,
  verified: false,
  suggestion: null,
  unlinked_sessions: 0,
  ...over,
});

const service = (id: string, name: string, accounts: ServiceAccount[]) => ({
  service_id: id,
  name,
  connector: name.toLowerCase(),
  available: true,
  accounts,
});

const OVERVIEW: AccountsOverview = {
  services: [
    service("plex", "Plex", [
      account("1", {
        username: "tomtom.4",
        display_name: "Thomas Meunier",
        email: "Tomtom.Meunier@gmail.com",
      }),
      account("2", { username: "jeremie.d", email: "jeremie@example.org", linked_user_id: "u-jeremie" }),
      account("3", { username: "morgane", display_name: "Morgane" }),
      account("4", { username: "morgane.s", display_name: "Morgane" }),
    ]),
    service("tautulli", "Tautulli", [
      account("10", { username: "tomtom.4", email: "tomtom.meunier@gmail.com" }),
      account("11", { username: "Jérémie.D" }),
    ]),
    service("seerr", "Seerr", [
      account("20", { display_name: "tomtom", email: "tomtom.meunier@gmail.com" }),
      account("21", { email: "jeremie@example.org" }),
      account("22", { username: "lone.wolf" }),
    ]),
    service("romm", "RomM", [account("30", { username: "Tomtom-4" })]),
  ],
  members: [{ id: "u-jeremie", login: "jeremie", display_name: "Jérémie", email: "jeremie@example.org" }],
};

describe("proposals", () => {
  const proposals = propose(OVERVIEW);
  const of = (key: string) => proposals.find((p) => p.accounts.some((r) => r.key === key));

  it("groups one person's accounts across services, the strongest reason first", () => {
    const thomas = of("plex:1");
    expect(thomas?.accounts.map((r) => r.key).sort()).toEqual([
      "plex:1",
      "romm:30",
      "seerr:20",
      "tautulli:10",
    ]);
    expect(thomas?.reasons).toEqual(["email", "login", "name"]);
    expect(thomas).toMatchObject({ member: null, display_name: "Thomas Meunier", selected: true });
    expect(thomas?.email).toBe("tomtom.meunier@gmail.com");
    expect(thomas?.login).toBe("tomtom.4");
  });

  it("sends accounts to the member a linked account or the e-mail already points to", () => {
    expect(of("seerr:21")).toMatchObject({ member: "u-jeremie", selected: true });
    expect(of("tautulli:11")).toMatchObject({ member: "u-jeremie" });
  });

  it("never puts two accounts of one service together; a lone account is left unticked", () => {
    expect(of("plex:3")?.accounts).toHaveLength(1);
    expect(of("plex:4")?.accounts).toHaveLength(1);
    expect(of("plex:3")).not.toBe(of("plex:4"));
    expect(of("seerr:22")).toMatchObject({ selected: false, reasons: [] });
    expect(proposals.some((p) => p.accounts.some((r) => r.key === "plex:2"))).toBe(false); // linked already
  });

  it("leaves out a former account (no access any more), even with the same name as a current one", () => {
    const withFormer: AccountsOverview = {
      ...OVERVIEW,
      services: OVERVIEW.services.map((block) =>
        block.service_id === "plex"
          ? {
              ...block,
              accounts: [
                ...block.accounts,
                account("5", { username: "tomtom.4", display_name: "Old", active: false }),
              ],
            }
          : block,
      ),
    };
    const again = propose(withFormer);
    expect(again.some((p) => p.accounts.some((r) => r.key === "plex:5"))).toBe(false);
    expect(formerAccounts(withFormer)).toBe(1);
  });

  it("lists the known members first, then the groups, then the lone accounts", () => {
    expect(proposals[0]?.member).toBe("u-jeremie");
    expect(proposals.at(-1)?.accounts).toHaveLength(1);
  });
});

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <main>
        <ServiceAccountsPanel />
      </main>
    </QueryClientProvider>,
  );
}

describe("proposals screen", () => {
  it("opens on the proposals, applies the ticked ones (a member made, the accounts linked)", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "GET") return json(200, OVERVIEW);
      const body = await request.json();
      calls.push({ method: request.method, path, body });
      if (path === "/api/v1/users") return json(201, { user_id: "u-new", verification_token: null });
      return json(200, { linked: true, attributed_sessions: 0 });
    };
    const { container } = renderPanel();
    expect(await screen.findByRole("heading", { name: "Proposed members" })).toBeInTheDocument();
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    // keep only Thomas's proposal, renamed
    fireEvent.click(screen.getByRole("button", { name: "Untick all" }));
    const thomas = screen.getByRole("checkbox", { name: "Thomas Meunier" });
    fireEvent.click(thomas);
    const card = thomas.closest("li") as HTMLElement;
    fireEvent.change(within(card).getByLabelText("Name"), { target: { value: "Thomas" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply the ticked proposals" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(4));
    expect(calls[0]).toEqual({
      method: "POST",
      path: "/api/v1/users",
      // issue 583: simply created — no invitation
      body: { login: "tomtom.4", display_name: "Thomas", email: "tomtom.meunier@gmail.com", invite: false },
    });
    expect(calls.slice(1).map((c) => (c.body as { user_id: string }).user_id)).toEqual(
      Array(4).fill("u-new"),
    );
    expect(await screen.findByText("1 proposal applied")).toBeInTheDocument();
    expect(screen.queryByLabelText("Activation link — Thomas")).toBeNull();
    expect(screen.getByText(/The accounts are active right away/)).toBeInTheDocument();
  });

  it("invites the new members when the admin chooses so (activation links shown)", async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "GET") return json(200, OVERVIEW);
      const body = await request.json();
      calls.push({ path, body });
      if (path === "/api/v1/users") return json(201, { user_id: "u-new", verification_token: "tok" });
      return json(200, { linked: true, attributed_sessions: 0 });
    };
    renderPanel();
    expect(await screen.findByRole("group", { name: "New members" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Create them directly/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /Invite them/ }));
    fireEvent.click(screen.getByRole("button", { name: "Untick all" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Thomas Meunier" }));
    fireEvent.click(screen.getByRole("button", { name: "Apply the ticked proposals" }));
    await waitFor(() => expect(calls.filter((c) => c.path === "/api/v1/users")).toHaveLength(1));
    expect(calls[0]?.body).toMatchObject({ invite: true });
    expect(await screen.findByLabelText("Activation link — Thomas Meunier")).toHaveValue(
      `${globalThis.location.origin}/verify#token=tok`,
    );
    expect(screen.getByText(/activates their account from their link/)).toBeInTheDocument();
  });

  it("refuses a login the portal would not take, moves an account between proposals, opens Advanced", async () => {
    fake.handler = () => json(200, OVERVIEW);
    renderPanel();
    const thomas = (await screen.findByRole("checkbox", { name: "Thomas Meunier" })).closest(
      "li",
    ) as HTMLElement;
    fireEvent.change(within(thomas).getByLabelText("Login"), { target: { value: "x" } });
    expect(within(thomas).getByRole("alert")).toHaveTextContent("3 to 64 characters");
    expect(screen.getByRole("button", { name: "Apply the ticked proposals" })).toBeDisabled();
    // take RomM out: it becomes its own proposal, unticked
    const romm = { name: "Take RomM — Tomtom-4 out of this proposal" };
    fireEvent.click(within(thomas).getByRole("button", romm));
    expect(within(thomas).queryByRole("button", romm)).not.toBeInTheDocument();
    const lone = screen.getByRole("checkbox", { name: "Tomtom-4" });
    expect(lone).not.toBeChecked();
    // and back again
    fireEvent.change(within(thomas).getByLabelText("Add an account"), { target: { value: "romm:30" } });
    expect(within(thomas).getByRole("button", romm)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Tomtom-4" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Advanced: link by hand" }));
    expect(await screen.findByRole("button", { name: "Back to the proposals" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search an account" })).toBeInTheDocument();
  });
});
