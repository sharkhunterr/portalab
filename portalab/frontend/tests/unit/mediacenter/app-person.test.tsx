import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 620: a person's page in the phone app — an actor's, a director's, an author's, a narrator's: who they
// are, what they are known for, their titles in the library and their whole filmography; a title of the library
// opens in the app, one it lacks opens the sheet to ask for it. A title's cast and crew lead there.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { appPersonPath, PersonScreen } from "../../../src/features/mediacenter/app/person";
import { TitlePage } from "../../../src/features/mediacenter/app/TitlePage";
import { json } from "../../support/fake-api";

afterEach(cleanup);

function credit(over: Record<string, unknown>) {
  return {
    tmdb_id: "1",
    kind: "movie",
    title: "A film",
    year: 2000,
    role: null,
    department: "cast",
    poster: null,
    image_id: null,
    rating: 7,
    votes: 100,
    status: "missing",
    object_id: null,
    route: null,
    ...over,
  };
}

const HANKS = {
  name: "Tom Hanks",
  portrait: null,
  sources: ["TMDB"],
  roles: ["cast", "director"],
  titles: 1,
  credits: [
    {
      role: "cast",
      items: [
        { id: "m-1", kind: "movie", title: "Forrest Gump", year: 1994, available: true, image_id: null },
      ],
    },
  ],
  profile: {
    biography: "An American actor.",
    birthday: "1956-07-09",
    deathday: null,
    place_of_birth: "Concord, California",
    known_for: "Acting",
    popularity: 50,
    also_known_as: [],
    imdb: "nm0000158",
  },
  known_for: [
    credit({
      tmdb_id: "13",
      title: "Forrest Gump",
      year: 1994,
      role: "Forrest",
      status: "available",
      object_id: "m-1",
      route: "/media/m-1",
    }),
    credit({
      tmdb_id: "857",
      title: "Saving Private Ryan",
      year: 1998,
      role: "Captain Miller",
      route: "/media/discover/movie/857",
    }),
  ],
  filmography: [
    credit({
      tmdb_id: "13",
      title: "Forrest Gump",
      year: 1994,
      role: "Forrest",
      status: "available",
      object_id: "m-1",
      route: "/media/m-1",
    }),
    credit({
      tmdb_id: "857",
      title: "Saving Private Ryan",
      year: 1998,
      role: "Captain Miller",
      route: "/media/discover/movie/857",
    }),
    credit({
      tmdb_id: "9",
      title: "That Thing You Do!",
      year: 1996,
      department: "directing",
      status: "requested",
    }),
  ],
  counts: { available: 1, missing: 1, requested: 1 },
  askable: true,
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function serve(person: unknown, status = 200) {
  fake.handler = (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/api/v1/media/person") return json(status, person);
    if (url.pathname === "/api/v1/me/media/follows") return json(200, { items: [] });
    return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
  };
}

function show(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/app/person/:name" element={<PersonScreen scrolled={false} />} />
          <Route path="/app/title/:id" element={<TitlePage scrolled={false} />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a person's page in the app", () => {
  it("tells who they are: name, roles, birth, figures", async () => {
    serve(HANKS);
    show(appPersonPath("Tom Hanks"));
    expect(await screen.findByRole("heading", { level: 1, name: "Tom Hanks" })).toBeTruthy();
    const roles = screen.getByRole("list", { name: "Role" });
    expect(
      within(roles)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Acting", "Directing"]);
    expect(screen.getByText(/Concord, California/)).toBeTruthy();
    expect(screen.getByText(/years old/)).toBeTruthy();
    expect(screen.getByText("An American actor.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Follow" })).toBeTruthy();
  });

  it("opens a title of the library in the app, and asks for one it lacks", async () => {
    serve(HANKS);
    show(appPersonPath("Tom Hanks"));
    const known = await screen.findByRole("region", { name: "Known for" });
    fireEvent.click(within(known).getByRole("button", { name: /Saving Private Ryan/ }));
    expect(await screen.findByRole("dialog", { name: "Saving Private Ryan" })).toBeTruthy();
    fireEvent.click(within(known).getByRole("button", { name: /Forrest Gump/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/title/m-1");
  });

  it("lists the whole filmography, by standing and by job", async () => {
    serve(HANKS);
    show(appPersonPath("Tom Hanks"));
    const films = await screen.findByRole("region", { name: "Filmography" });
    expect(within(films).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(within(films).getByRole("button", { name: "Available" }));
    expect(within(films).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(within(films).getAllByRole("button", { name: "All" })[0] as HTMLElement);
    fireEvent.click(within(films).getByRole("button", { name: "Directing" }));
    const rows = within(films).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("That Thing You Do!");
  });

  it("says when nobody has that name", async () => {
    serve({ type: "about:blank", title: "Not found", status: 404, code: "media.person_not_found" }, 404);
    show(appPersonPath("Nobody"));
    expect(await screen.findByText(/Nobody by that name|No one by that name/i)).toBeTruthy();
  });

  it("is where a title's cast leads, inside the app", async () => {
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/m-1")
        return json(200, {
          id: "m-1",
          kind: "movie",
          title: "Forrest Gump",
          year: 1994,
          available: true,
          fields: {},
          sources: [],
          parent_id: null,
        });
      if (url.pathname === "/api/v1/media/m-1/metadata")
        return json(200, {
          title: "Forrest Gump",
          overview: "",
          genres: [],
          backdrops: [],
          people: [
            { name: "Tom Hanks", role: "Forrest", department: "cast", image: null },
            { name: "Robert Zemeckis", role: "Director", department: "directing", image: null },
          ],
        });
      if (url.pathname === "/api/v1/media/person") return json(200, HANKS);
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    show("/app/title/m-1");
    fireEvent.click(await screen.findByRole("tab", { name: "Cast" }));
    fireEvent.click(await screen.findByRole("button", { name: "Robert Zemeckis" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/person/Robert%20Zemeckis");
  });
});
