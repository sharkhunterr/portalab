import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 601: the quotas' accounts ticked, then the same limits given to all of them in one call to the
// service's bulk route — an exempt account left out; a refusal keeps them ticked.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import RequestQuotasAdmin from "../../../src/features/admin/media/RequestQuotasAdmin";
import { json } from "../../support/fake-api";

const none = { movie: { limit: null, days: null }, tv: { limit: null, days: null } };
const account = (id: string, name: string, exempt = false) => ({
  account: id,
  name,
  member: { id: `m${id}`, name },
  exempt,
  own: none,
  movie: null,
  tv: null,
});
const OVERVIEW = {
  service_id: "s",
  defaults: none,
  accounts: [account("1", "Admin", true), account("2", "Camille"), account("3", "Hugo")],
};

function show(refuse = false) {
  const sent: unknown[] = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "PUT" && path.endsWith("/quotas/accounts")) {
      sent.push(await request.json());
      return refuse ? json(502, { title: "No", status: 502 }) : json(200, OVERVIEW);
    }
    return json(200, OVERVIEW);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestQuotasAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return sent;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));

describe("the quotas' bulk limits", () => {
  it("gives the ticked accounts the same limits in one call, the exempt one left out", async () => {
    const sent = show();
    await tick("Admin");
    await tick("Camille");
    await tick("Hugo");
    expect(screen.getByText("3 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set limits · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "2 accounts picked" });
    fireEvent.change(within(dialog).getAllByRole("spinbutton")[0] as HTMLElement, { target: { value: "3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await screen.findByText("Limits changed for 2 accounts");
    expect(sent).toEqual([
      { movie: { limit: 3, days: null }, tv: { limit: null, days: null }, accounts: ["2", "3"] },
    ]);
    expect((screen.getByRole("checkbox", { name: "Select « Camille »" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("keeps the accounts ticked when the service refuses", async () => {
    show(true);
    await tick("Camille");
    fireEvent.click(screen.getByRole("button", { name: "Set limits · 1" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Apply" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("checkbox", { name: "Select « Camille »" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });
});
