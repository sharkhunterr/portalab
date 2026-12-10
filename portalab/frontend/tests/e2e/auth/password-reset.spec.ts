import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubApi } from "../../a11y/support";
import { expectNoOverflow } from "../support/portal";

// Issue 588 — « Forgot password? » end to end in the browser (the API stubbed): the sign-in page offers it
// when the portal does, the request gets the same answer whatever it names, and the e-mailed link's token
// leaves the address bar at once and travels in the request's body — no third-party resource on the way.

const TOKEN = "k".repeat(43);

async function stubReset(page: Page, enabled = true) {
  await stubApi(page);
  const asked: unknown[] = [];
  const confirmed: Array<{ url: string; body: unknown }> = [];
  await page.route("**/api/v1/auth/password-reset", (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ enabled }),
      });
    asked.push(route.request().postDataJSON());
    return route.fulfill({
      status: 202,
      contentType: "application/json",
      body: JSON.stringify({ status: "accepted", detail: "If an account matches…" }),
    });
  });
  await page.route("**/api/v1/auth/password-reset/confirm", (route) => {
    confirmed.push({ url: route.request().url(), body: route.request().postDataJSON() });
    return route.fulfill({ status: 204, body: "" });
  });
  return { asked, confirmed };
}

function watchOrigins(page: Page): Set<string> {
  const origins = new Set<string>();
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http")) origins.add(url.origin);
  });
  return origins;
}

test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

test("a member asks for a link, then chooses a new password from it", async ({ page, baseURL }) => {
  const origins = watchOrigins(page);
  const { asked, confirmed } = await stubReset(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("heading", { name: "Forgot your password?" })).toBeVisible();
  await expectNoOverflow(page, "the request page");
  await page.getByLabel("Login or e-mail address").fill("chloe@example.org");
  await page.getByRole("button", { name: "Send me a link" }).click();
  await expect(page.getByRole("status")).toContainText("If an account matches");
  expect(asked).toEqual([{ identifier: "chloe@example.org" }]);

  await page.goto(`/reset-password#token=${TOKEN}`);
  await expect(page.getByRole("heading", { name: "Choose a new password" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.href)).toBe(`${baseURL}/reset-password`);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await page.getByLabel("New password", { exact: true }).fill("a brand new passphrase");
  await page.getByLabel("The new password again").fill("a brand new passphrase");
  await page.getByRole("button", { name: "Save the new password" }).click();
  await expect(page.getByRole("status")).toContainText("every session of your account was signed out");
  expect(confirmed).toHaveLength(1);
  expect(new URL(confirmed[0]?.url ?? "").search).toBe("");
  expect(confirmed[0]?.body).toEqual({ token: TOKEN, password: "a brand new passphrase" });
  expect([...origins]).toEqual([new URL(baseURL ?? "").origin]); // nothing from elsewhere
});

test("the sign-in page says nothing of it while it is off", async ({ page }) => {
  await stubReset(page, false);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Forgot password?" })).toHaveCount(0);
});
