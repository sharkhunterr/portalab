import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Issue 647 — the portal's features built on the assistant (« Une envie ? » on the media page): each on
// unless the Admin turns it off in Settings › AI.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { FeatureSettings } from "../../../src/features/ai/admin/AiSettings";
import { json } from "../../support/fake-api";

describe("the assistant's features", () => {
  it("are on by default and the Admin turns one off", async () => {
    const saved: unknown[] = [];
    const config = (off: string[]) => ({
      values: { features_disabled: off },
      provider_secret_set: false,
      available: true,
      tools: [],
      features: ["media.mood"],
    });
    let off: string[] = [];
    fake.handler = async (request) => {
      if (new URL(request.url).pathname !== "/api/v1/admin/ai/config") return json(404, {});
      if (request.method === "PUT") {
        const body = (await request.json()) as { features_disabled: string[] };
        saved.push(body);
        off = body.features_disabled;
      }
      return json(200, config(off));
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <FeatureSettings />
      </QueryClientProvider>,
    );
    const mood = (await screen.findByRole("checkbox", { name: /In the mood for/ })) as HTMLInputElement;
    expect(mood.checked).toBe(true);
    expect(screen.getByText(/picks up to five titles of the library/)).toBeTruthy();
    fireEvent.click(mood);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toEqual([{ features_disabled: ["media.mood"], mood_candidates: 15 }]));
  });

  it("sets how many titles « Une envie ? » hands the AI to choose from", async () => {
    const saved: unknown[] = [];
    fake.handler = async (request) => {
      if (new URL(request.url).pathname !== "/api/v1/admin/ai/config") return json(404, {});
      if (request.method === "PUT") saved.push(await request.json());
      return json(200, {
        values: { features_disabled: [], mood_candidates: 15 },
        provider_secret_set: false,
        available: true,
        tools: [],
        features: ["media.mood"],
      });
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <FeatureSettings />
      </QueryClientProvider>,
    );
    const count = (await screen.findByLabelText(/Titles handed to the AI/)) as HTMLInputElement;
    expect(count.value).toBe("15");
    fireEvent.change(count, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved).toEqual([{ features_disabled: [], mood_candidates: 25 }]));
  });
});
