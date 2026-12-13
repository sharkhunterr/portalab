import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// 027 / issue 620: a service's last hours as micro-bars — 48 on the portal, 24 in the phone app's narrow cards.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { UptimeBars } from "../../src/features/services/UptimeBars";
import { json } from "../support/fake-api";

const buckets = Array.from({ length: 50 }, (_, i) => ({
  start: new Date(Date.UTC(2026, 11, 10, i)).toISOString(),
  gap: i === 49,
  ...(i === 49 ? {} : { availability: i === 48 ? 0.5 : 1 }),
}));

function show(hours?: number) {
  const asked: string[] = [];
  fake.handler = (request) => {
    asked.push(new URL(request.url).searchParams.get("from") ?? "");
    return json(200, { buckets });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <UptimeBars serviceId="s-1" {...(hours ? { hours } : {})} />
    </QueryClientProvider>,
  );
  return asked;
}

describe("a service's micro-bars", () => {
  it("draws the last 24 hours when asked, the latest last, told as such", async () => {
    const asked = show(24);
    const bars = await screen.findByRole("img", { name: /last 24 hours/ });
    const levels = [...bars.children].map((b) => b.getAttribute("data-level"));
    expect(levels).toHaveLength(24);
    expect(levels.slice(-2)).toEqual(["down", "none"]);
    expect(Date.now() - Date.parse(asked[0] ?? "")).toBeLessThan(24 * 3600_000 + 60_000);
  });

  it("draws 48 by default", async () => {
    show();
    const bars = await screen.findByRole("img", { name: /last 48 hours/ });
    expect(bars.children).toHaveLength(48);
  });
});
