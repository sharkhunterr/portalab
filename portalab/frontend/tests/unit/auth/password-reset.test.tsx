import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 588 — « Forgot password? »: the link only when offered, the same answer whatever matched, the token
// taken out of the address bar and posted in the body, the policy's and the link's errors in words.

const fake = vi.hoisted(() => {
  const state = {
    handler: (_: Request): Response | Promise<Response> => new Response(null, { status: 404 }),
    requests: [] as Request[],
  };
  return state;
});

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler, set: (h) => (fake.handler = h) });
  installed.requests = fake.requests;
  return importOriginal();
});

import { AuthGate, forgotErrorMessage, LoginForm } from "../../../src/features/auth";
import { ForgotPasswordForm, ResetPasswordForm, resetToken } from "../../../src/features/auth/PasswordReset";
import { ApiError } from "../../../src/state/regions";
import { json } from "../../support/fake-api";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const TOKEN = "k".repeat(43);
const SENT = "If an account matches, an e-mail with a link to choose a new password is on its way.";

beforeEach(() => {
  fake.requests.length = 0;
  fake.handler = () => json(404, {});
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

function offered(enabled: boolean) {
  return (request: Request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/auth/password-reset" && request.method === "GET") return json(200, { enabled });
    return json(404, {});
  };
}

describe("the sign-in form", () => {
  it("offers « Forgot password? » only when the portal does", async () => {
    fake.handler = offered(true);
    render(withClient(<LoginForm />));
    const link = await screen.findByRole("link", { name: "Forgot password?" });
    expect(link).toHaveAttribute("href", "/forgot-password");
  });

  it("says nothing of it when the feature is off", async () => {
    fake.handler = offered(false);
    render(withClient(<LoginForm />));
    await waitFor(() =>
      expect(fake.requests.some((r) => new URL(r.url).pathname === "/api/v1/auth/password-reset")).toBe(true),
    );
    expect(screen.queryByRole("link", { name: "Forgot password?" })).not.toBeInTheDocument();
  });
});

describe("ForgotPasswordForm", () => {
  it("posts the login or address and always shows the same answer", async () => {
    fake.handler = () => json(202, { status: "accepted", detail: "If an account matches…" });
    render(withClient(<ForgotPasswordForm />));
    fireEvent.change(screen.getByLabelText("Login or e-mail address"), { target: { value: "  chloe  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a link" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(SENT);
    await waitFor(() => expect(status).toHaveFocus());
    const request = fake.requests.at(-1);
    expect(request?.method).toBe("POST");
    expect(await request?.json()).toEqual({ identifier: "chloe" });
    expect(screen.queryByLabelText("Login or e-mail address")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to sign-in" })).toHaveAttribute("href", "/");
  });

  it("waits for something to send", () => {
    render(withClient(<ForgotPasswordForm />));
    expect(screen.getByRole("button", { name: "Send me a link" })).toBeDisabled();
  });

  it("explains a refusal without a word about the account", async () => {
    fake.handler = () => json(429, { code: "auth.throttled", status: 429, retry_after_seconds: 60 });
    render(withClient(<ForgotPasswordForm />));
    fireEvent.change(screen.getByLabelText("Login or e-mail address"), { target: { value: "chloe" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts");
  });

  it("maps the problem codes", () => {
    expect(forgotErrorMessage(new ApiError(404, "x", "auth.password_reset_unavailable"))).toContain(
      "does not offer password reset",
    );
    expect(forgotErrorMessage(new ApiError(500, "x"))).toBe("Something went wrong. Try again.");
    expect(forgotErrorMessage(new Error("boom"))).toBe("Something went wrong. Try again.");
  });
});

describe("ResetPasswordForm", () => {
  it("reads the token after « # » only", () => {
    expect(resetToken({ hash: `#token=${TOKEN}` })).toBe(TOKEN);
    expect(resetToken({ hash: "" })).toBe("");
    expect(resetToken(undefined)).toBe("");
  });

  it("takes the token out of the address bar and posts it in the body", async () => {
    window.history.replaceState(null, "", `/reset-password#token=${TOKEN}`);
    fake.handler = () => new Response(null, { status: 204 });
    render(withClient(<ResetPasswordForm initialToken={TOKEN} />));
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/reset-password");
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a brand new passphrase" } });
    fireEvent.change(screen.getByLabelText("The new password again"), {
      target: { value: "a brand new passphrase" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save the new password" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "every session of your account was signed out",
    );
    const request = fake.requests.at(-1);
    expect(new URL(request?.url ?? "").pathname).toBe("/api/v1/auth/password-reset/confirm");
    expect(new URL(request?.url ?? "").search).toBe("");
    expect(await request?.json()).toEqual({ token: TOKEN, password: "a brand new passphrase" });
  });

  it("checks both fields match before sending anything", async () => {
    render(withClient(<ResetPasswordForm initialToken={TOKEN} />));
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a brand new passphrase" } });
    fireEvent.change(screen.getByLabelText("The new password again"), { target: { value: "another one" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the new password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The two passwords are not the same.");
    expect(fake.requests).toHaveLength(0);
  });

  it("says when the link is spent, and offers a new one", async () => {
    fake.handler = () => json(400, { code: "auth.invalid_token", status: 400 });
    render(withClient(<ResetPasswordForm initialToken={TOKEN} />));
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a brand new passphrase" } });
    fireEvent.change(screen.getByLabelText("The new password again"), {
      target: { value: "a brand new passphrase" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save the new password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid, was already used or has expired");
    expect(screen.getByRole("link", { name: "Ask for a new link" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(screen.getByRole("button", { name: "Save the new password" })).toBeDisabled();
  });

  it("tells why the policy refused the password, the link still usable", async () => {
    fake.handler = () => json(422, { code: "user.password_common", status: 422, detail: "common" });
    render(withClient(<ResetPasswordForm initialToken={TOKEN} />));
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "password123456" } });
    fireEvent.change(screen.getByLabelText("The new password again"), {
      target: { value: "password123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save the new password" }));
    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("Something went wrong");
    expect(screen.getByRole("button", { name: "Save the new password" })).toBeEnabled();
  });

  it("without a token, points to a new request", () => {
    render(withClient(<ResetPasswordForm />));
    expect(screen.getByRole("alert")).toHaveTextContent("opens from the link of the e-mail");
    expect(screen.getByRole("link", { name: "Ask for a new link" })).toBeInTheDocument();
  });
});

describe("AuthGate", () => {
  it("routes /forgot-password and /reset-password before any session check", () => {
    const { unmount } = render(
      withClient(<AuthGate location={{ pathname: "/forgot-password", search: "" }}>{() => null}</AuthGate>),
    );
    expect(screen.getByRole("heading", { name: "Forgot your password?" })).toBeInTheDocument();
    unmount();
    render(
      withClient(
        <AuthGate location={{ pathname: "/reset-password", search: "", hash: `#token=${TOKEN}` }}>
          {() => null}
        </AuthGate>,
      ),
    );
    expect(screen.getByRole("heading", { name: "Choose a new password" })).toBeInTheDocument();
    expect(screen.getByLabelText("New password")).toBeInTheDocument();
  });
});
