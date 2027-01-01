import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

// Issue 684 — the rules of the server are written with the terms: a place for them in the text, their order,
// and the alerts they answer.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import TermsAdmin from "../../../src/features/terms/TermsAdmin";
import { json } from "../../support/fake-api";

const VERSION = {
  version: 3,
  title: "Conditions",
  summary: "",
  html: "<p>Be kind.</p>",
  body_md: "Be kind.",
  rules: [] as object[],
  requires_acceptance: true,
  published_at: "2027-01-01T10:00:00Z",
  acceptances: 2,
};
let versions = [VERSION];
let sent: Record<string, unknown>[] = [];

beforeEach(() => {
  versions = [VERSION];
  sent = [];
  fake.handler = async (request) => {
    if (request.method === "POST" && request.url.endsWith("/admin/terms")) {
      sent.push(await request.json());
      return json(201, { ...VERSION, version: 4 });
    }
    return json(200, { versions, members_up_to_date: 2, enabled: true, on_sign_in: false });
  };
});

const show = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TermsAdmin />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Conditions"));
};
const publish = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Publish" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
  await waitFor(() => expect(sent).toHaveLength(1));
};

it("gives the first rule a place in the text and sends it with its alerts", async () => {
  await show();
  fireEvent.click(screen.getByRole("button", { name: "Add a rule" }));
  fireEvent.change(screen.getByLabelText("Rule"), { target: { value: "One person" } });
  fireEvent.change(screen.getByLabelText("Matching Tracearr alerts"), {
    target: { value: "Device Velocity, , ab, Simultaneous" },
  });
  await publish();
  expect(sent[0]).toMatchObject({
    body_md: "Be kind.\n\n## Rules of the server\n\n{{rules}}\n",
    rules: [{ title: "One person", text: "", alerts: ["Device Velocity", "Simultaneous"] }],
  });
});

it("starts from the rules in force, moves and removes them", async () => {
  const rule = (title: string) => ({ title, text: "", alerts: [] });
  versions = [{ ...VERSION, body_md: "{{rules}}", rules: [rule("A"), rule("B"), rule("C")] }];
  await show();
  expect(screen.getByText(/3 rules/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Move up · Rule 3" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove · Rule 1" }));
  await publish();
  expect(sent[0]).toMatchObject({ body_md: "{{rules}}", rules: [rule("C"), rule("B")] });
});
