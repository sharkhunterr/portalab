import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 548: on a phone, the menu's profile card opens the media center's apps in beta (the avatar menu is a
// desktop's), for a member who may watch.

const fake = vi.hoisted(() => ({ apps: true }));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi, json } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", {
    get: () => (request: Request) =>
      new URL(request.url).pathname === "/api/v1/me/permissions"
        ? json(200, { permissions: ["media.read"], roles: [] })
        : new URL(request.url).pathname === "/api/v1/media/apps"
          ? json(200, { enabled: fake.apps })
          : json(200, {}),
  });
  return importOriginal();
});

import { ProfileCard } from "../../../src/shell/header/ProfileCard";

describe("the phone menu's profile card", () => {
  it("links to the phone and TV apps in beta", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const data = { me: { id: "u1", display_name: "Léa", login: "lea" }, progression: null } as never;
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProfileCard data={data} onSignOut={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findByRole("link", { name: /Beta · Phone app/ })).getAttribute("href")).toBe("/app");
    expect(screen.getByRole("link", { name: /Beta · TV app/ }).getAttribute("href")).toBe("/tv");
  });

  it("leaves them out while the administrator has not opened them", async () => {
    fake.apps = false;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const data = { me: { id: "u1", display_name: "Léa", login: "lea" }, progression: null } as never;
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ProfileCard data={data} onSignOut={() => undefined} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("link", { name: /Beta/ })).toBeNull();
    fake.apps = true;
  });
});
