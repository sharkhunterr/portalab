import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 586 — « My library accounts »: the member signs in once with their own Grimmory account (the password
// sent, then cleared from the page), sees why the library refused (a wrong password, too many of them, another
// account than theirs), and signs out; no card without a library offering a sign-in.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { LibraryAccessCard, toSignIn } from "../../../src/features/media/links/LibraryAccess";
import { json } from "../../support/fake-api";

const SERVICE = "00000000-0000-0000-0000-000000000005";
const base = {
  service_id: SERVICE,
  service_name: "Grimmory",
  linked_account: "7",
  linked_username: "zoe",
  service_account: false,
  required: true,
};

function show(at = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <LibraryAccessCard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("my library accounts", () => {
  it("signs in, tells why the library refused, then signs out", async () => {
    let state = "none";
    const answers = [
      json(422, { code: "media.access_refused", title: "refused" }),
      json(429, { code: "media.access_throttled", title: "throttled", retry_after: 600 }),
      json(409, { code: "media.access_wrong_account", title: "wrong", linked_username: "zoe" }),
    ];
    const sent: unknown[] = [];
    const calls: string[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      calls.push(`${request.method} ${path}`);
      if (path === "/api/v1/media/library-access" && request.method === "GET")
        return json(200, [{ ...base, state, username: state === "linked" ? "zoe" : null }]);
      if (path === `/api/v1/media/library-access/${SERVICE}` && request.method === "POST") {
        sent.push(await request.json());
        const next = answers.shift();
        if (next) return next;
        state = "linked";
        return json(200, { ...base, state, username: "zoe" });
      }
      if (request.method === "DELETE") {
        state = "none";
        return new Response(null, { status: 204 });
      }
      return json(200, []);
    };
    show();
    expect(await screen.findByLabelText("Username")).toHaveProperty("value", "zoe");
    const password = screen.getByLabelText("Password");
    const signIn = () => {
      fireEvent.change(password, { target: { value: "pw" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in to Grimmory" }));
    };
    signIn();
    expect(await screen.findByText("Grimmory refused this username or password.")).toBeTruthy();
    expect((password as HTMLInputElement).value).toBe(""); // never kept in the page
    signIn();
    expect(await screen.findByText("Too many wrong passwords. Try again in 10 min.")).toBeTruthy();
    signIn();
    expect(await screen.findByText(/This is not the account linked to you \(zoe\)/)).toBeTruthy();
    signIn();
    await waitFor(() => expect(sent.length).toBe(4));
    expect(await screen.findByText("Signed in as zoe")).toBeTruthy();
    expect(sent).toContainEqual({ username: "zoe", password: "pw" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(calls).toContain(`DELETE /api/v1/media/library-access/${SERVICE}`));
  });

  it("asks nothing of the library's own account, and nothing without a library", async () => {
    expect(toSignIn({ ...base, state: "none", service_account: true })).toBe(false);
    expect(toSignIn({ ...base, state: "linked" })).toBe(false);
    expect(toSignIn({ ...base, state: "expired" })).toBe(true);
    expect(toSignIn({ ...base, state: "none", required: false, linked_account: null })).toBe(false);
    fake.handler = () => json(200, []);
    show();
    await waitFor(() => expect(screen.queryByText("My library accounts")).toBeNull());
  });

  it("opens from the « access expired » notice on its password, the username already given (issue 631)", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/media/library-access")
        return json(200, [{ ...base, linked_username: null, state: "expired", username: "zoe" }]);
      return json(200, []);
    };
    show(`/settings/media-accounts?reconnect=${SERVICE}`);
    expect(await screen.findByText("Expired")).toBeTruthy();
    expect(screen.getByLabelText("Username")).toHaveProperty("value", "zoe");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Password")));
  });
});
