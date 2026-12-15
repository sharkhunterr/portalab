import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 548: « My settings » open inside the phone app — the portal's page in an app screen, its links to
// other settings staying in the app. Issue 633: « All my settings » is the app's own screen — the pages in
// groups and a search through every setting.

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  installFakeApi();
  return importOriginal();
});
vi.mock("../../../src/features/auth/useAuth", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMe: () => ({ data: { id: "u-1", profile_of: null } }),
}));
vi.mock("../../../src/pages/AppearanceRoute", () => ({
  default: () => (
    <>
      <p>The appearance page</p>
      <a href="/settings/language">Language</a>
    </>
  ),
}));

import { SettingsScreen } from "../../../src/features/mediacenter/app/settings";

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/app/me/settings"]}>
        <Routes>
          <Route path="/app/me/settings/*" element={<SettingsScreen scrolled={false} />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("my settings in the app", () => {
  it("lists the pages as the app's rows, each opening the page in an app screen whose links stay inside", async () => {
    mount();
    expect(screen.getByRole("heading", { name: "All my settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Appearance/ }));
    await vi.waitFor(() =>
      expect(screen.getByTestId("where").textContent).toBe("/app/me/settings/appearance"),
    );
    expect(await screen.findByText("The appearance page")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Display" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Language" }));
    await vi.waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/app/me/settings/language"));
  });

  it("finds a setting by its words and opens its page", async () => {
    mount();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search a setting" }), {
      target: { value: "password" },
    });
    const found = await screen.findByRole("button", { name: /^Password/ });
    expect(screen.queryByRole("button", { name: /^Appearance/ })).toBeNull();
    fireEvent.click(found);
    await vi.waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/app/me/settings/account"));
  });
});
