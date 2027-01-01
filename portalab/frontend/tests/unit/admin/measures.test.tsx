import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 684 — warn, restrict, ban, delete: nothing leaves before the preview is confirmed, a service that did
// not follow is said, a deletion needs the name; the member is told until they say they read it.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { ActOn } from "../../../src/features/admin/measures/ActOn";
import { MemberMeasures } from "../../../src/features/admin/measures/MemberMeasures";
import { MeasureNotice, MyRestrictions } from "../../../src/features/measures/MyMeasures";
import { json } from "../../support/fake-api";

const AT = "2027-01-01T10:00:00Z";
const measure = (over: object) => ({
  id: "m1",
  kind: "warning",
  rule: "One account, one person",
  rules: [] as object[],
  message: "",
  features: [],
  services: [],
  quota: null,
  channels: ["portal"],
  emailed: null,
  created_at: AT,
  created_by: null,
  author: "Boss",
  ends_at: null,
  read_at: null,
  lifted_at: null,
  lifted_by: null,
  active: false,
  deleting: false,
  ...over,
});
const STATE = {
  state: "active",
  name: "Tom",
  refusal: null as string | null,
  email: true,
  terms: null as number | null,
  rules: [] as object[],
  measures: [] as object[],
  services: [
    { id: "s1", name: "Plex", account: "tom42", linked: true },
    { id: "s2", name: "RomM", account: null, linked: false },
  ],
  accounts: [] as object[],
  quota: true,
  quota_error: null,
};

let state = STATE;
let mine: object[] = [];
let sent: { path: string; body: unknown }[] = [];

beforeEach(() => {
  state = STATE;
  mine = [];
  sent = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname.replace("/api/v1", "");
    if (request.method === "POST") {
      const text = await request.text();
      sent.push({ path, body: text ? JSON.parse(text) : null });
      if (path.endsWith("/preview"))
        return json(200, {
          subject: "Hello",
          body: "The rules",
          blocks: [{ title: "Rules concerned", lines: [{ text: "1. One person", why: "Never lent." }] }],
          said_title: null,
          said: null,
          notification: "",
        });
      if (path.endsWith("/deletion")) return json(200, { due_at: AT });
      if (path.endsWith("/password")) return json(200, { password: "fresh-one" });
      if (path.endsWith("/read")) {
        mine = [];
        return new Response(null, { status: 204 });
      }
      return json(200, state);
    }
    return json(200, path === "/me/measures" ? mine : state);
  };
});

function show(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const act = (done = vi.fn(), alerts: string[] = []) => {
  show(
    <ActOn
      userId="u1"
      name="Tom"
      rule={alerts.length ? "" : "Simultaneous Location"}
      alerts={alerts}
      onDone={done}
    >
      {(open) => (
        <button type="button" onClick={open}>
          go
        </button>
      )}
    </ActOn>,
  );
  fireEvent.click(screen.getByRole("button", { name: "go" }));
  return done;
};
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

describe("acting on a member", () => {
  it("warns with the alert's rule, once the preview is confirmed", async () => {
    const done = act();
    expect(await screen.findByLabelText("Rule concerned")).toHaveValue("Simultaneous Location");
    await click("See before sending");
    expect(await screen.findByText("The rules")).toBeInTheDocument();
    expect(screen.getByText("Never lent.")).toBeInTheDocument();
    expect(sent.map((s) => s.path)).toEqual(["/admin/members/u1/measures/preview"]);
    state = { ...STATE, measures: [measure({ emailed: false })] };
    await click("Warn");
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(done.mock.calls[0]?.[0]).toEqual({ text: "Tom is warned. The e-mail was not sent.", bad: true });
    expect(sent[1]?.body).toMatchObject({
      kind: "warning",
      rule: "Simultaneous Location",
      channels: ["portal", "email"],
      features: [],
      ends_at: null,
    });
  });

  const RULES = [
    { number: 1, title: "One person", text: "Never lent.", alerts: ["simultaneous", "Device Velocity"] },
    { number: 2, title: "Discretion", text: "", alerts: [] },
  ];

  it("ticks the rule of the server the alert answers, and sends those chosen", async () => {
    state = { ...STATE, terms: 4, rules: RULES };
    act();
    expect(await screen.findByLabelText("1. One person")).toBeChecked();
    expect(screen.getByText("Tracearr alert · Never lent.")).toBeInTheDocument();
    expect(screen.getByLabelText("2. Discretion")).not.toBeChecked();
    expect(screen.getByLabelText("Another reason")).toHaveValue(""); // the rule says it already
    fireEvent.click(screen.getByLabelText("2. Discretion"));
    await click("See before sending");
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]?.body).toMatchObject({ rules: [1, 2], terms: 4, rule: "" });
  });

  it("keeps the name of an alert no rule answers", async () => {
    state = { ...STATE, terms: 4, rules: RULES.slice(1) };
    act();
    expect(await screen.findByLabelText("Another reason")).toHaveValue("Simultaneous Location");
  });

  it("ticks the rules the alerts of a card answer, and lets them be unticked", async () => {
    state = { ...STATE, terms: 4, rules: RULES };
    act(vi.fn(), ["Device Velocity Detection"]);
    const one = await screen.findByLabelText("1. One person");
    expect(one).toBeChecked();
    fireEvent.click(one);
    expect(one).not.toBeChecked();
    expect(screen.getByRole("button", { name: "See before sending" })).toBeDisabled();
  });

  it("restricts only what is ticked, for the time chosen", async () => {
    act();
    fireEvent.click(await screen.findByRole("radio", { name: /Restrict/ }));
    expect(screen.getByRole("button", { name: "See before sending" })).toBeDisabled();
    expect(screen.queryByLabelText("RomM")).toBeNull(); // no account of theirs there
    fireEvent.click(screen.getByLabelText("Games"));
    fireEvent.click(screen.getByLabelText("Plex"));
    fireEvent.click(screen.getByLabelText("Limit the number of requests"));
    fireEvent.change(screen.getByLabelText("Films"), { target: { value: "2" } });
    await click("See before sending");
    await click("Restrict");
    await waitFor(() => expect(sent).toHaveLength(2));
    const body = sent[1]?.body as { ends_at: string };
    expect(body).toMatchObject({
      kind: "restriction",
      features: ["games"],
      services: ["s1"],
      quota: { movie: { limit: 2, days: 7 }, tv: { limit: 1, days: 7 } },
    });
    expect(Math.round((Date.parse(body.ends_at) - Date.now()) / 86_400_000)).toBe(7);
  });

  it("names what a ban cuts and where it cannot, and says a service that did not follow", async () => {
    const done = act();
    fireEvent.click(await screen.findByRole("radio", { name: /Ban/ }));
    expect(screen.getByText("Plex").closest("li")).toHaveTextContent("tom42");
    expect(screen.getByText("RomM").closest("li")).toHaveTextContent("No linked account");
    expect(screen.queryByLabelText("Portal notification")).toBeNull();
    expect(screen.getByLabelText("Duration")).toHaveValue("0"); // no end unless chosen
    await click("See before sending");
    state = {
      ...STATE,
      accounts: [
        { service_id: "s1", name: "Plex", state: "cutting", error: "unavailable", needs_password: false },
      ],
    };
    await click("Ban");
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(done.mock.calls[0]?.[0].bad).toBe(true);
    expect(sent[1]?.body).toMatchObject({ kind: "ban", ends_at: null, channels: ["email"] });
  });

  it("offers nothing towards an administrator", async () => {
    state = { ...STATE, refusal: "administrator" };
    act();
    expect(await screen.findByText(/This is an administrator/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "See before sending" })).toBeNull();
  });
});

describe("a member's measures", () => {
  it("lifts a ban after asking, and deletes only with the name typed", async () => {
    state = { ...STATE, measures: [measure({ kind: "ban", active: true })] };
    show(<MemberMeasures userId="u1" />);
    await click("Delete for good");
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Delete for good" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "tom" } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(sent).toEqual([{ path: "/admin/members/u1/measures/deletion", body: { name: "tom" } }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await click("Lift");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Lift" }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe("/admin/members/u1/measures/m1/lift"));
  });

  it("does not offer the deletion of a member who is not banned", async () => {
    state = { ...STATE, measures: [measure({ kind: "restriction", active: true, features: ["games"] })] };
    show(<MemberMeasures userId="u1" />);
    expect(await screen.findByText("Games: closed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete for good" })).toBeNull();
  });

  it("asks a silent service again and gives a new password once", async () => {
    state = {
      ...STATE,
      accounts: [
        { service_id: "s1", name: "Plex", state: "restoring", error: "unavailable", needs_password: false },
        { service_id: "s3", name: "Grimmory", state: "restored", error: null, needs_password: true },
      ],
    };
    show(<MemberMeasures userId="u1" />);
    await click("New password");
    expect(await screen.findByText("fresh-one")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByText("fresh-one")).toBeNull());
    await click("Try again");
    await waitFor(() => expect(sent.at(-1)?.path).toBe("/admin/members/u1/measures/retry"));
  });
});

describe("what the member sees", () => {
  it("shows a warning until they say they read it", async () => {
    mine = [
      measure({ message: "Please stop", rules: [{ number: 2, title: "Discretion", text: "Say nothing." }] }),
    ];
    show(<MeasureNotice />);
    expect(await screen.findByText("Please stop")).toBeInTheDocument();
    expect(screen.getByText("Discretion").closest("li")).toHaveTextContent("Discretion — Say nothing.");
    await click("I understand");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent[0]?.path).toBe("/me/measures/m1/read");
  });

  it("leaves them the page with « Later », without counting it as read", async () => {
    mine = [measure({})];
    show(<MeasureNotice />);
    await click("Later");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent).toEqual([]);
  });

  it("keeps the restrictions in force on their page, read or not", async () => {
    mine = [measure({ kind: "restriction", read_at: AT, services: ["Plex"] }), measure({ id: "m2" })];
    show(<MyRestrictions />);
    expect(await screen.findByText("Plex: access closed")).toBeInTheDocument();
    expect(screen.getAllByText(/One account, one person/)).toHaveLength(1);
  });
});
