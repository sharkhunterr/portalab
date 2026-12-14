import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — the household's profiles in the app: who else shares the account by my name, « who is there »
// as the app's sheet (a child's code on the app's keys), and back on the same screen as them — never the
// portal's home; right after signing in, the whole screen chooses, the app's way.

const tile = (id: string, name: string, kind: string, color: string, pin = false) => ({
  id,
  display_name: name,
  kind,
  color,
  has_avatar: false,
  has_pin: pin,
  needs_pin: pin,
});
const session = (mustChoose: boolean) => ({
  enabled: true,
  made: true,
  owner_id: "u-me",
  active_id: mustChoose ? null : "u-me",
  must_choose: mustChoose,
  members: [
    tile("u-me", "Jérémie", "owner", "#7c5cff"),
    tile("u-lea", "Léa", "standard", "#f0508c"),
    tile("u-tom", "Tom", "child", "#2ec4b6", true),
  ],
});

async function open(page: Page, width: number, mustChoose = false) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  // after the sign-in's own (the last route registered answers)
  await page.route("**/api/v1/household/session", (route) => route.fulfill({ json: session(mustChoose) }));
  const switched: unknown[] = [];
  await page.route("**/api/v1/household/switch", (route) => {
    switched.push(route.request().postDataJSON());
    const body = route.request().postDataJSON() as { pin?: string };
    if (body.pin && body.pin !== "1234")
      return route.fulfill({
        status: 403,
        contentType: "application/problem+json",
        json: { type: "about:blank", title: "Wrong PIN", status: 403, code: "household.wrong_pin" },
      });
    return route.fulfill({ status: 204 });
  });
  await page.goto("/app/me");
  return switched;
}

for (const width of [360, 412]) {
  test(`switching profile in the app at ${width}px`, async ({ page }) => {
    const switched = await open(page, width);
    const switcher = page.getByRole("button", { name: "Switch profile" });
    await expect(switcher).toBeVisible({ timeout: 20000 });
    await switcher.click();
    const sheet = page.getByRole("dialog", { name: "Who's there?" });
    await expect(sheet.getByRole("button", { name: /Léa/ })).toBeVisible();
    await expectNoOverflow(page, `app-profiles@${width}`);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/profiles-${width}.png` });
    await sheet.getByRole("button", { name: /Tom/ }).click();
    await expect(sheet.getByText("Tom's PIN")).toBeVisible();
    for (const digit of "9999") await sheet.getByRole("button", { name: `Digit ${digit}` }).click();
    await sheet.getByRole("button", { name: "Open" }).click();
    await expect(sheet.getByRole("alert")).toBeVisible();
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/profiles-${width}-pin.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-bsheet__panel").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    for (const digit of "1234") await sheet.getByRole("button", { name: `Digit ${digit}` }).click();
    await sheet.getByRole("button", { name: "Open" }).click();
    await expect(page).toHaveURL(/\/app\/me$/); // back on the same screen, as Tom
    expect(switched.at(-1)).toEqual({ user_id: "u-tom", pin: "1234" });
  });
}

test("choosing who is there right after signing in, in the app", async ({ page }) => {
  const switched = await open(page, 390, true);
  const chooser = page.getByRole("main", { name: "Who's there?" });
  await expect(chooser).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".household-picker")).toHaveCount(0); // not the portal's picker
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/profiles-gate.png` });
  const axe = await new AxeBuilder({ page }).include(".mc-chooser-page").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  await chooser.getByRole("button", { name: /Léa/ }).click();
  await expect(page).toHaveURL(/\/app\/me$/);
  expect(switched.at(-1)).toEqual({ user_id: "u-lea" });
});
