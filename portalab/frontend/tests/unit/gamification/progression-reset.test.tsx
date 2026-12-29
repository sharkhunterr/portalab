import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Issue 557 — the danger zone's dialog: what would be erased (the server's counts), then the confirmation
// word, the password and the backup's passphrase — the button waits for all three; a refusal is told.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { plain, ResetForm } from "../../../src/features/gamification/admin/ProgressionReset";
import { json } from "../../support/fake-api";

const PREVIEW = {
  members: 3,
  backup: true,
  words: { en: "RESET", fr: "RÉINITIALISER" },
  counts: {
    gamification: { xp: 1250, coins: 340, achievements: 7, quests: 2 },
    marketplace: { items: 5, reserve: 1 },
    cards: { cards: 12, packs: 2 },
  },
};

function serve(sent: Array<{ path: string; body: unknown }>, answer: () => Response) {
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path.endsWith("/progression-reset/preview")) return json(200, PREVIEW);
    if (request.method === "POST" && path.endsWith("/progression-reset")) {
      sent.push({ path, body: await request.json() });
      return answer();
    }
    return json(404, {});
  };
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ResetForm />
    </QueryClientProvider>,
  );
}

function fill(word: string, password: string, passphrase: string) {
  fireEvent.change(screen.getByLabelText("Type RESET to confirm"), { target: { value: word } });
  fireEvent.change(screen.getByLabelText("Your password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText(/Passphrase of the backup/), { target: { value: passphrase } });
}

describe("progression reset", () => {
  it("shows the counts and waits for the word, the password and the passphrase", async () => {
    const sent: Array<{ path: string; body: unknown }> = [];
    serve(sent, () =>
      json(200, {
        reset: "r1",
        members: 3,
        erased: PREVIEW.counts,
        rows: {},
        backup: "home-20261207-120000-before-progression-reset.plbackup",
        preferences: 1,
      }),
    );
    show();
    const stats = await screen.findByRole("list", { name: "What will be erased" });
    expect(stats.textContent).toContain("Members concerned");
    expect(stats.textContent).toContain("3");
    expect(stats.textContent).toContain("XP held");
    expect(stats.textContent).toMatch(/1[, {2}]?250/);
    expect(stats.textContent).toContain("Items owned");
    expect(stats.textContent).toContain("Cards owned");

    const go = screen.getByRole("button", { name: /Erase every member's progression/ });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    fill("RESE", "secret", "a long enough passphrase");
    expect((go as HTMLButtonElement).disabled).toBe(true); // the word is not there yet
    fill("reset", "", "a long enough passphrase");
    expect((go as HTMLButtonElement).disabled).toBe(true); // no password
    fill("reset", "secret", "too short");
    expect((go as HTMLButtonElement).disabled).toBe(true); // a passphrase of 12 characters at least
    fill(" reset ", "secret", "a long enough passphrase");
    expect((go as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(go);
    await waitFor(() =>
      expect(sent).toEqual([
        {
          path: "/api/v1/admin/gamification/progression-reset",
          body: { confirm: " reset ", password: "secret", passphrase: "a long enough passphrase" },
        },
      ]),
    );
    expect(await screen.findByText("3 members are back to zero.")).toBeTruthy();
    expect(screen.getByText(/home-20261207-120000-before-progression-reset\.plbackup/)).toBeTruthy();
  });

  it("tells a wrong password, and erases nothing", async () => {
    const sent: Array<{ path: string; body: unknown }> = [];
    serve(sent, () => json(401, { title: "Invalid credentials", code: "auth.invalid_credentials" }));
    show();
    await screen.findByRole("list", { name: "What will be erased" });
    fill("RESET", "wrong", "a long enough passphrase");
    fireEvent.click(screen.getByRole("button", { name: /Erase every member's progression/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("Wrong password: nothing was erased.");
    expect(sent).toHaveLength(1);
  });

  it("compares the word as the server does: without case nor accents", () => {
    expect(plain(" Réinitialiser ")).toBe(plain("REINITIALISER"));
    expect(plain("RÉINITIALISER")).toBe("reinitialiser");
    expect(plain("RESET")).not.toBe(plain("RESTE"));
  });
});
