import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 678: a profile in the phone app wears what the member chose — banner or film backdrop, name style, title,
// badges —, and one's own opens the picker right there.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { MemberView } from "../../../src/features/mediacenter/app/community";
import { json } from "../../support/fake-api";

const LOOKS = {
  banner: "ocean",
  frame: "gold",
  name: "neon",
  title: { key: "t-1", label: "Ghost hunter" },
  badges: { items: [{ key: "b-1", label: "Pioneer", icon: "star" }] },
};

function show(looks: object, me = "u-9") {
  const sent: Array<{ path: string; body: unknown }> = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "PUT") {
      sent.push({ path, body: await request.json() });
      return json(200, {});
    }
    if (path.endsWith("/community/members/u-1"))
      return json(200, { id: "u-1", display_name: "Zoe", looks, sections: [] });
    if (path.endsWith("/users/u-1/profile"))
      return json(200, { fields: [{ key: "bio", value: "Horror first." }] });
    if (path.endsWith("/me/profile-looks"))
      return json(200, {
        banners: [
          { key: "ocean", locked: false },
          { key: "forest", locked: false },
        ],
        frames: [],
        backgrounds: [],
        names: [],
        levels: [],
        titles: [],
        badges: [],
        backdrop: { unlocked: false },
        equipped: looks,
      });
    if (path.endsWith("/api/v1/me")) return json(200, { id: me, display_name: "Me" });
    return json(200, []);
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/community/members/u-1"]}>
        <Routes>
          <Route path="/app/community/members/:id" element={<MemberView scrolled={false} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return sent;
}

describe("a member's page in the phone app", () => {
  it("wears the banner, the frame, the name's style, the title and the badges", async () => {
    show(LOOKS);
    expect(await screen.findByText("Ghost hunter")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Badges" })).getByText("Pioneer")).toBeTruthy();
    expect(document.querySelector(".mc-whohero__banner")?.getAttribute("data-banner")).toBe("ocean");
    expect(document.querySelector(".avatar-frame")?.getAttribute("data-frame")).toBe("gold");
    expect(document.querySelector(".mc-me__name .name-style")?.getAttribute("data-name")).toBe("neon");
    expect(await screen.findByText("Horror first.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Customise" })).toBeNull(); // someone else's
  });

  it("shows the film backdrop before the design, with its film", async () => {
    show({ ...LOOKS, backdrop: { object_id: "m-1", ref: "/heat.jpg", title: "Heat" } });
    expect(await screen.findByText(/Heat/)).toBeTruthy();
    expect(document.querySelector(".mc-whohero__banner")?.getAttribute("data-banner")).toBe("backdrop");
  });

  it("stays plain when nothing is worn", async () => {
    show({});
    await screen.findByText("Horror first.");
    expect(document.querySelector(".mc-whohero__banner")).toBeNull();
    expect(document.querySelector(".mc-whohero")?.hasAttribute("data-banner")).toBe(false);
  });

  it("opens the looks' picker on one's own page, and wears the one picked", async () => {
    const sent = show(LOOKS, "u-1");
    fireEvent.click(await screen.findByRole("button", { name: "Customise" }));
    const sheet = await screen.findByRole("dialog");
    fireEvent.click(await within(sheet).findByRole("button", { name: /Forest/ }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ path: "/api/v1/me/profile-looks", body: { slot: "banner", value: "forest" } });
  });
});
