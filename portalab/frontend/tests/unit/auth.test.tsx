import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// 002 T049 — auth screens: non-enumerating messages, focus on errors, CSRF header, gate behaviour.

const fake = vi.hoisted(() => {
  const state = {
    handler: (_: Request): Response | Promise<Response> => new Response(null, { status: 404 }),
    requests: [] as Request[],
  };
  return state;
});

vi.mock("../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler, set: (h) => (fake.handler = h) });
  installed.requests = fake.requests;
  return importOriginal();
});

import { api, readCookie } from "../../src/api/client";
import { AuthGate, LoginForm, loginErrorMessage, VerifyForm } from "../../src/features/auth";
import { setProofHandler } from "../../src/features/auth/proof";
import { ApiError } from "../../src/state/regions";
import { json, ME } from "../support/fake-api";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const INVALID = { code: "auth.invalid_credentials", title: "Invalid credentials", status: 401 };

beforeEach(() => {
  fake.requests.length = 0;
  fake.handler = () => json(404, {});
});

describe("loginErrorMessage", () => {
  it("never distinguishes unknown logins from wrong passwords", () => {
    expect(loginErrorMessage(new ApiError(401, "x", "auth.invalid_credentials"))).toBe(
      "The login or password is incorrect.",
    );
    expect(loginErrorMessage(new ApiError(401, "anything"))).toBe("The login or password is incorrect.");
  });

  it("explains throttling and pending deletion", () => {
    expect(loginErrorMessage(new ApiError(429, "x", "auth.throttled", { retry_after_seconds: 8 }))).toContain(
      "8 seconds",
    );
    const pending = new ApiError(403, "x", "auth.account_unavailable", {
      deletion_cancellable_until: "2026-11-01T00:00:00Z",
    });
    expect(loginErrorMessage(pending)).toContain("scheduled for deletion");
  });
});

describe("readCookie", () => {
  it("reads one cookie among several", () => {
    expect(readCookie("b", "a=1; b=two%20words; c=3")).toBe("two words");
    expect(readCookie("z", "a=1")).toBeUndefined();
  });
});

describe("LoginForm", () => {
  it("shows the generic error, focused, after a failed sign-in", async () => {
    fake.handler = () => json(401, INVALID);
    render(withClient(<LoginForm />));
    fireEvent.change(screen.getByLabelText("Login or e-mail"), { target: { value: "ghost" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The login or password is incorrect.");
    await waitFor(() => expect(alert).toHaveFocus());
  });

  it("offers to cancel a pending deletion after valid credentials", async () => {
    fake.handler = (request) =>
      request.url.endsWith("/auth/login")
        ? json(403, { code: "auth.account_unavailable", deletion_cancellable_until: "2026-11-01T00:00:00Z" })
        : json(204, null);
    render(withClient(<LoginForm />));
    fireEvent.change(screen.getByLabelText("Login or e-mail"), { target: { value: "alice" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the deletion" }));
    expect(await screen.findByRole("status")).toHaveTextContent("The deletion was cancelled");
    expect(fake.requests.at(-1)?.url).toContain("/api/v1/auth/deletion/cancel");
  });
});

describe("LoginForm second step (issue 408)", () => {
  it("asks for the app's code after a right password, and signs in with it", async () => {
    const asked: { path: string; body: unknown }[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "POST") asked.push({ path, body: await request.json() });
      if (path === "/api/v1/auth/login")
        return json(200, { mfa_required: true, challenge: "c".repeat(43), expires_in: 300 });
      if (path === "/api/v1/auth/login/mfa") {
        const { code } = (asked.at(-1)?.body ?? {}) as { code?: string };
        return code === "123456"
          ? json(200, { csrf_token: "t", expires_at: "2026-12-01T00:00:00Z" })
          : json(422, { code: "auth.mfa_code_wrong", title: "x", status: 422 });
      }
      return json(404, {});
    };
    render(withClient(<LoginForm />));
    fireEvent.change(screen.getByLabelText("Login or e-mail"), { target: { value: "ada" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "right" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const code = await screen.findByLabelText("Code");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(screen.getByRole("heading", { name: "Two-step verification" })).toBeTruthy();

    fireEvent.change(code, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This code is not right");
    await waitFor(() => expect(alert).toHaveFocus());

    fireEvent.change(code, { target: { value: " 123456 " } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() =>
      expect(asked.at(-1)).toEqual({
        path: "/api/v1/auth/login/mfa",
        body: { challenge: "c".repeat(43), code: "123456" },
      }),
    );
  });

  it("goes back to the password when the sign-in waited too long", async () => {
    fake.handler = (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/auth/login")
        return json(200, { mfa_required: true, challenge: "c".repeat(43), expires_in: 300 });
      if (path === "/api/v1/auth/login/mfa")
        return json(401, { code: "auth.mfa_expired", title: "x", status: 401 });
      return json(404, {});
    };
    render(withClient(<LoginForm />));
    fireEvent.change(screen.getByLabelText("Login or e-mail"), { target: { value: "ada" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "right" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("waited too long");
    expect(screen.getByRole("button", { name: "Verify" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Back to the password" }));
    expect(await screen.findByLabelText("Password")).toHaveValue("");
  });
});

describe("LoginForm terms (issue 157)", () => {
  it("shows no terms link while the administrators do not offer them", async () => {
    fake.handler = () => json(401, { code: "unauthorized", title: "Authentication required", status: 401 });
    render(withClient(<LoginForm />));
    await waitFor(() => expect(fake.requests.some((r) => r.url.endsWith("/api/v1/auth/terms"))).toBe(true));
    expect(screen.queryByRole("button", { name: "Terms of use" })).toBeNull();
  });

  it("offers the terms in force when the administrators chose so", async () => {
    const terms = { version: 2, title: "Rules", summary: "", html: "<p>Be kind.</p>" };
    fake.handler = (request) =>
      request.url.endsWith("/api/v1/auth/terms")
        ? json(200, { terms: { ...terms, requires_acceptance: true, published_at: "2026-10-19T00:00:00Z" } })
        : json(404, {});
    render(withClient(<LoginForm />));
    fireEvent.click(await screen.findByRole("button", { name: "Terms of use" }));
    expect(await screen.findByRole("dialog", { name: "Rules" })).toHaveTextContent("Be kind.");
  });
});

describe("LoginForm direct single sign-on (issue 541)", () => {
  const sso = (direct: boolean) => (request: Request) =>
    request.url.endsWith("/api/v1/auth/oidc")
      ? json(200, { enabled: true, label: "Authentik", direct })
      : json(404, {});

  function at(search: string) {
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, search, pathname: "/media", replace });
    return replace;
  }

  beforeEach(() => {
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("goes straight to the provider, back where the visitor was", async () => {
    fake.handler = sso(true);
    const replace = at("");
    render(withClient(<LoginForm />));
    // issue 598: only asks whether this browser is signed in there (never the provider's form)
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith("/api/v1/auth/oidc/start?next=%2Fmedia&silent=1"),
    );
    expect(screen.getByRole("link", { name: "Signing in with Authentik…" })).toBeInTheDocument();
    // the button itself opens the provider's sign-in, as before
    expect(screen.getByRole("link", { name: "Signing in with Authentik…" })).toHaveAttribute(
      "href",
      "/api/v1/auth/oidc/start?next=%2Fmedia",
    );
    vi.unstubAllGlobals();
  });

  it("stays on the page when the administrators did not choose it", async () => {
    fake.handler = sso(false);
    const replace = at("");
    render(withClient(<LoginForm />));
    expect(await screen.findByRole("link", { name: "Sign in with Authentik" })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("back with nobody signed in at the provider: the button, no error, no new try (issue 598)", async () => {
    fake.handler = sso(true);
    const replace = at("?sso=none");
    render(withClient(<LoginForm />));
    expect(await screen.findByRole("link", { name: "Sign in with Authentik" })).toBeInTheDocument();
    expect(screen.queryByText(/did not succeed/)).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("stays for the local password, after a failed sign-on, and after signing out here", async () => {
    for (const search of ["?local=1", "?sso=failed"]) {
      fake.handler = sso(true);
      const replace = at(search);
      const { unmount } = render(withClient(<LoginForm />));
      expect(await screen.findByRole("link", { name: "Sign in with Authentik" })).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
      unmount();
    }
    sessionStorage.setItem("portalab.signedOut", "1");
    const replace = at("");
    render(withClient(<LoginForm />));
    expect(await screen.findByText("You are signed out.")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("proof of who holds the session (issue 280)", () => {
  const proof = () => json(403, { code: "auth.confirm_required", title: "Confirm it is you", status: 403 });

  it("asks once, then sends the very same request again", async () => {
    let calls = 0;
    fake.handler = (request) => {
      if (!request.url.endsWith("/api/v1/admin/config")) return json(404, {});
      calls += 1;
      return calls === 1 ? proof() : json(200, { applied: true });
    };
    const asked = vi.fn(async () => true);
    const uninstall = setProofHandler(asked);
    try {
      const answer = await api.PUT("/api/v1/admin/config", {
        body: {
          changes: [
            { key: "security.egress.enabled", value: true, scope: "global", scope_ref: "", unset: false },
          ],
          reason: "",
        },
      });
      expect(answer.data).toEqual({ applied: true });
      expect(asked).toHaveBeenCalledTimes(1);
      const sent = fake.requests.filter((r) => r.url.endsWith("/api/v1/admin/config"));
      expect(sent).toHaveLength(2);
      const [first, again] = await Promise.all(sent.map((r) => r.clone().text()));
      expect(again).toBe(first); // the very same body, sent again
      expect(calls).toBe(2);
    } finally {
      uninstall();
    }
  });

  it("gives the refusal back when the member cancels", async () => {
    fake.handler = proof;
    const uninstall = setProofHandler(async () => false);
    try {
      await expect(
        api.POST("/api/v1/admin/backups", {
          body: { passphrase: "a long passphrase", history: false, media: true },
        }),
      ).rejects.toMatchObject({
        code: "auth.confirm_required",
      });
    } finally {
      uninstall();
    }
  });
});

describe("CSRF", () => {
  it("sends the CSRF header on unsafe methods only", async () => {
    // jsdom refuses __Host- cookies outside a secure context, so the cookie jar is stubbed
    const cookie = vi.spyOn(document, "cookie", "get").mockReturnValue("__Host-portalab_csrf=abc123");
    fake.handler = () => json(400, { code: "auth.invalid_token" });
    render(withClient(<VerifyForm initialToken="0123456789abcdef0123" />));
    fireEvent.click(screen.getByRole("button", { name: "Activate" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid or has expired");
    expect(fake.requests.at(-1)?.headers.get("X-CSRF-Token")).toBe("abc123");
    cookie.mockRestore();
  });
});

describe("AuthGate", () => {
  it("shows the sign-in form to anonymous visitors", async () => {
    fake.handler = () => json(401, { code: "unauthorized" });
    render(withClient(<AuthGate location={{ pathname: "/", search: "" }}>{() => <p>portal</p>}</AuthGate>));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.queryByText("portal")).not.toBeInTheDocument();
  });

  it("renders the portal for a signed-in user", async () => {
    fake.handler = () => json(200, ME);
    render(
      withClient(
        <AuthGate location={{ pathname: "/", search: "" }}>
          {(me) => <p>hello {me.display_name}</p>}
        </AuthGate>,
      ),
    );
    expect(await screen.findByText("hello Alice")).toBeInTheDocument();
  });

  it("routes /verify links to the activation form with the token prefilled", () => {
    render(
      withClient(
        <AuthGate location={{ pathname: "/verify", search: "?token=abcdefabcdefabcdef12" }}>
          {() => null}
        </AuthGate>,
      ),
    );
    expect(screen.getByLabelText("Activation code")).toHaveValue("abcdefabcdefabcdef12");
  });

  it("shows the unavailable state when the API is down", async () => {
    fake.handler = () => json(503, { code: "auth.unavailable" });
    render(withClient(<AuthGate location={{ pathname: "/", search: "" }}>{() => <p>portal</p>}</AuthGate>));
    // issue 16: the portal's own page — what happens, a countdown and « Retry »
    expect(await screen.findByText("The portal is unavailable for a moment")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
