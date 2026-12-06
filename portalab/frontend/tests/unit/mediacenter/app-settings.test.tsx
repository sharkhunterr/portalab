import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 548: « My settings » open inside the phone app — the portal's page in an app screen, its links to
// other settings staying in the app.

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  installFakeApi();
  return importOriginal();
});
vi.mock("../../../src/features/settings/SettingsLayout", () => ({
  SettingsHome: () => (
    <a href="/settings/appearance" data-testid="to-appearance">
      Appearance
    </a>
  ),
}));
vi.mock("../../../src/pages/AppearanceRoute", () => ({ default: () => <p>The appearance page</p> }));

import { SettingsScreen } from "../../../src/features/mediacenter/app/settings";

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

describe("my settings in the app", () => {
  it("shows the portal's page in an app screen and keeps its links inside", async () => {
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
    fireEvent.click(await screen.findByTestId("to-appearance"));
    await vi.waitFor(() =>
      expect(screen.getByTestId("where").textContent).toBe("/app/me/settings/appearance"),
    );
    expect(await screen.findByText("The appearance page")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Display" })).toBeTruthy();
  });
});
