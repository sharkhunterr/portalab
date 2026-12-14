import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — feedback in the app: the built-in forms in the member's words (their name, their questions), my
// feedback named by its form, and one of them opened: my answers, the team's replies and what was done.

const BUG = {
  key: "bug_report",
  kind: "bug_report",
  label: "Report a bug",
  version: 1,
  description: "",
  requested: false,
  fields: [
    { key: "what", label: "What went wrong?", type: "text", required: true },
    { key: "steps", label: "How to reproduce", type: "long_text" },
  ],
};
const OWN = { ...BUG, key: "essai", kind: "survey", label: "Mon essai", fields: [] };
const at = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
const MINE = {
  id: "f-1",
  form_key: "bug_report",
  form_version: 1,
  kind: "bug_report",
  status: "converted",
  payload: { what: "The player stops", steps: "Open a film\nWait ten minutes" },
  submitter_id: "u-me",
  created_at: at(30),
  reply: "Looking into it.",
  replied_at: at(20),
  form_label: "Report a bug",
  rewards: ["50 XP"],
};
const DETAIL = {
  ...MINE,
  answers: [
    { key: "what", label: "What went wrong?", type: "text", value: "The player stops" },
    { key: "steps", label: "How to reproduce", type: "long_text", value: "Open a film\nWait ten minutes" },
  ],
  history: [
    { kind: "read", text: null, detail: {}, at: at(25) },
    { kind: "replied", text: "Looking into it.", detail: {}, at: at(20) },
    { kind: "rewarded", text: null, detail: { label: "50 XP" }, at: at(10) },
    { kind: "converted", text: null, detail: { target: "ticket", label: "T-000042", id: "t-42" }, at: at(5) },
  ],
};

async function open(page: Page, width: number, path: string) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/feedback/forms", (route) => route.fulfill({ json: [BUG, OWN] }));
  await page.route("**/api/v1/me/feedback/requests", (route) => route.fulfill({ json: [] }));
  await page.route(/\/api\/v1\/me\/feedback$/, (route) => route.fulfill({ json: [MINE] }));
  await page.route("**/api/v1/me/feedback/f-1", (route) => route.fulfill({ json: DETAIL }));
  await signIn(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({
      json: { permissions: ["media.read", "support.feedback", "feedback.submit"], roles: [] },
    }),
  );
  await page.goto(path);
}

for (const width of [360, 412]) {
  test(`feedback and one of mine in the app at ${width}px`, async ({ page }) => {
    await open(page, width, "/app/feedback");
    const mine = page.getByRole("region", { name: "My feedback" });
    await expect(mine.getByText("Report a bug")).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("bug_report")).toHaveCount(0); // named by its form, never its key
    await expect(page.getByText("Mon essai")).toBeVisible(); // a form of the administrator's own: its words
    await mine.getByRole("button", { name: /Report a bug/ }).click();
    await expect(page).toHaveURL(/\/app\/feedback\/f-1$/);
    const sent = page.getByRole("region", { name: "What I sent" });
    await expect(sent.getByText("What went wrong?")).toBeVisible();
    await expect(sent.getByText("The player stops")).toBeVisible();
    const follow = page.getByRole("list", { name: "What happened" });
    await expect(follow.getByText("Looking into it.")).toBeVisible();
    await expect(follow.getByText("Reward received: 50 XP")).toBeVisible();
    await expect(follow.getByText("Followed in ticket T-000042")).toBeVisible();
    await expectNoOverflow(page, `app-feedback@${width}`);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/feedback-${width}.png` });
    const axe = await new AxeBuilder({ page })
      .include(".mc-ticket__head")
      .include(".mc-answers")
      .include(".mc-thread")
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    await page.getByRole("button", { name: "Open the ticket" }).click();
    await expect(page).toHaveURL(/\/app\/support\/t-42$/);
  });
}
