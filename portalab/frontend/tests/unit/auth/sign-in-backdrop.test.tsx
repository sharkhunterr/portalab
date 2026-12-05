import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 545: the sign-in page's background — the wall of posters, the neutral one, and the background the
// browser remembers (its last member's own), asked for by its key.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null, { status: 404 }),
  requests: [] as Request[],
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler, set: (h) => (fake.handler = h) });
  installed.requests = fake.requests;
  return importOriginal();
});

import { rememberSignInBackground, SignInBackdrop } from "../../../src/features/auth/SignInBackdrop";
import { json } from "../../support/fake-api";

function withClient(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  fake.requests.length = 0;
  rememberSignInBackground(null);
});

describe("the sign-in page's background", () => {
  it("draws the wall of the library's posters", async () => {
    const posters = Array.from({ length: 16 }, (_, i) => `/api/v1/auth/sign-in-background/posters/p${i}`);
    fake.handler = () => json(200, { kind: "posters", posters });
    const { container } = render(withClient(<SignInBackdrop />));
    await waitFor(() => expect(container.querySelectorAll(".signin-wall img").length).toBe(32));
    expect(container.querySelector(".signin-backdrop")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("falls back to the neutral background when the portal does not answer", async () => {
    fake.handler = () => json(500, {});
    const { container } = render(withClient(<SignInBackdrop />));
    await waitFor(() => expect(container.querySelector(".signin-backdrop--neutral")).not.toBeNull());
  });

  it("asks for the background this browser remembers", async () => {
    rememberSignInBackground("aurora-signin");
    fake.handler = () => json(200, { kind: "neutral" });
    render(withClient(<SignInBackdrop />));
    await waitFor(() => expect(fake.requests.length).toBeGreaterThan(0));
    expect(new URL(fake.requests[0]?.url ?? "").searchParams.get("look")).toBe("aurora-signin");
  });
});
