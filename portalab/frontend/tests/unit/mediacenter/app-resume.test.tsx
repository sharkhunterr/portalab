import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 548: « Continue » on the phone tells how far I am — the server's share (0–1) drawn as such, not as a
// percent (it once showed a dot) — and what is left: « Audiobook · 1 h 00 left ».

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { useProgress } from "../../../src/features/mediacenter/app/ui";
import { RowView } from "../../../src/features/mediacenter/shared";
import { json } from "../../support/fake-api";

function Continue() {
  const progress = useProgress().data;
  return (
    <RowView
      row={{ key: "continue", shelf: "continue" }}
      variant="app"
      onFocus={() => {}}
      onOpen={() => {}}
      progress={progress}
    />
  );
}

describe("« Continue »", () => {
  it("draws the share heard and tells what is left", async () => {
    fake.handler = (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/media/discovery/continue")
        return json(200, {
          shelf: "continue",
          next_action: null,
          items: [
            { id: "a-1", kind: "audiobook", title: "Alien III", year: 2020, available: true, image_id: null },
          ],
        });
      if (path === "/api/v1/me/media/continue")
        return json(200, [
          { object_id: "a-1", kind: "audiobook", title: "Alien III", percent: 0.4, resume_position_s: 2400 },
        ]);
      return json(200, []);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Continue />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Audiobook · 1 h 00 left")).toBeTruthy();
    const bar = document.querySelector(".mc-card__progress > span") as HTMLElement;
    expect(bar.style.inlineSize).toBe("40%");
  });
});
