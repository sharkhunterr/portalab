// #57: a title the library's cleanup will delete says so on its poster, wherever the app shows it — not only
// on the « leaving soon » shelf (a saga, « you'll also like », a search…).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import type { MediaCard } from "../../../src/features/media/api";
import { CardView } from "../../../src/features/mediacenter/shared";
import { json } from "../../support/fake-api";

afterEach(cleanup);

const card = (id: string, title: string) =>
  ({ id, kind: "movie", title, year: 2019, image_id: null }) as MediaCard;

describe("the leaving badge on posters", () => {
  it("marks the titles the cleanup will delete, and only them", async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    fake.handler = (request) =>
      new URL(request.url).pathname === "/api/v1/media/leaving"
        ? json(200, { items: [{ id: "m-1", at: soon, seasons: 0 }] })
        : json(404, {});
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <CardView
            card={card("m-1", "Tanguy, le retour")}
            variant="app"
            onFocus={vi.fn()}
            onOpen={vi.fn()}
          />
          <CardView card={card("m-2", "Mauvaises herbes")} variant="app" onFocus={vi.fn()} onOpen={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const flag = await screen.findByText(/deleted in 3 days/i);
    expect(flag.closest(".mc-card__flag")?.getAttribute("data-tone")).toBe("danger");
    expect(flag.closest(".mc-card")?.textContent).toContain("Tanguy");
    expect(document.querySelectorAll(".mc-card__flag")).toHaveLength(1);
  });
});
