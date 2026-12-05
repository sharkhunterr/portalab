import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CALLBACK_PATH, ProviderSetup, START_PATH } from "../../../src/features/admin/ProviderSetup";

// The single sign-on's set-up says what the provider asks of the portal: the redirect URI (the one the
// portal sends, at the address this browser opens it at), the launch URL, a signing key.
describe("the provider's set-up", () => {
  it("gives the redirect URI and the launch URL the portal answers at", () => {
    render(<ProviderSetup />);
    const origin = window.location.origin;
    expect(screen.getByText(`${origin}${CALLBACK_PATH}`)).toBeTruthy();
    expect(screen.getByText(`${origin}${START_PATH}`)).toBeTruthy();
    expect(screen.getByText("openid email profile")).toBeTruthy();
  });

  it("matches the routes of the API", () => {
    expect(CALLBACK_PATH).toBe("/api/v1/auth/oidc/callback");
    expect(START_PATH).toBe("/api/v1/auth/oidc/start");
  });
});
