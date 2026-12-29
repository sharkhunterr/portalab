import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 672 — the film in the TV app, with a remote: OK pauses, the arrows move in it and reach the controls,
// « back » leaves the controls first, then the film; « resume » chosen on the title's page is not asked again.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
vi.mock("hls.js", () => ({
  default: class {
    static isSupported = () => true;
    static Events = { ERROR: "hlsError", MANIFEST_PARSED: "hlsManifestParsed" };
    on() {}
    loadSource() {}
    attachMedia() {}
    destroy() {}
  },
}));

import { PlayerPage } from "../../../src/features/media/player/PlayerPage";
import { json } from "../../support/fake-api";
import { INFO } from "./player-fixtures";

const ID = "0190f0a0-0000-7000-8000-0000000000bb";
const play = vi.fn(() => Promise.resolve());

beforeEach(() => {
  play.mockClear();
  Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: play });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: () => {} });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => {} });
  window.history.replaceState(null, "", "/tv/watch/x"); // the TV app's address (``inMediaCenter``)
});

function show(query = "") {
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/player")) return json(200, INFO);
    if (path.endsWith("/player/start"))
      return json(200, { ticket: `${"a".repeat(40)}.x`, playlist: "p.m3u8", subtitles: "none" });
    if (path.endsWith("/subtitles")) return json(200, { cues: [] });
    return new Response(null, { status: 204 });
  };
  const router = createMemoryRouter(
    [
      { path: "/tv/watch/:objectId", element: <PlayerPage /> },
      { path: "/tv/title/:objectId", element: <p>Title page</p> },
    ],
    { initialEntries: [`/tv/watch/${ID}${query}`] },
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });

describe("the player in the TV app", () => {
  it("puts the question it asks under the remote", async () => {
    show();
    const from = await screen.findByRole("button", { name: /20:34/ });
    await waitFor(() => expect(document.activeElement).toBe(from));
  });

  it("goes on where I stopped when « resume » was chosen before", async () => {
    show("?start=resume");
    await screen.findByRole("region", { name: /Alien/ });
    expect(screen.queryByRole("button", { name: /20:34/ })).toBeNull();
  });

  it("pauses with OK, moves with the arrows, and leaves the controls before the film", async () => {
    show("?start=0");
    const film = await screen.findByRole("region", { name: /Alien/ });
    await waitFor(() => expect(document.activeElement).toBe(film));
    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 100 });

    play.mockClear();
    press("Enter");
    expect(play).toHaveBeenCalledTimes(1);
    press("ArrowRight");
    expect(video.currentTime).toBe(110);
    press("ArrowLeft");
    expect(video.currentTime).toBe(100);

    press("ArrowDown"); // the controls, then the time bar above them
    expect(document.activeElement?.className).toContain("player-main");
    press("ArrowUp");
    expect(document.activeElement).toBe(screen.getByRole("slider", { name: "Position" }));
    press("ArrowRight");
    expect(video.currentTime).toBe(110);

    press("GoBack");
    expect(document.activeElement).toBe(film);
    press("GoBack");
    expect(await screen.findByText("Title page")).toBeTruthy();
  });
});
