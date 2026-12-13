import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — an incident in the phone app: its beacon in its severity's colour, where it stands on its four steps,
// the services it touches and what the team said; within a phone's width.

const HOUR = 3600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
const update = (seq: number, state: string, message: string, hours: number) => ({
  seq,
  state,
  severity: "major",
  message,
  at: ago(hours),
  author_user_id: null,
});
const OPEN = {
  id: "i-1",
  reference: "INC-0022",
  title: "Plex is not responding",
  summary: "Playback fails on every device; the library cannot be browsed.",
  severity: "major",
  state: "identified",
  source: "manual",
  banner: true,
  evidence: [],
  services: [
    { id: "s1", name: "Plex" },
    { id: "s2", name: "Tautulli" },
  ],
  created_at: ago(5),
  updated_at: ago(1),
  resolved_at: null as string | null,
  version: 3,
  updates: [
    update(1, "investigating", "We are looking into it.", 5),
    update(2, "identified", "The media server's disk is full; it is being cleared.", 1),
  ],
};
const RESOLVED = {
  ...OPEN,
  id: "i-2",
  reference: "INC-0021",
  severity: "critical",
  state: "resolved",
  resolved_at: ago(0.5),
  updates: [...OPEN.updates, update(3, "resolved", "Everything is back.", 0.5)],
};

async function open(page: Page, width: number, incident: typeof OPEN) {
  await page.setViewportSize({ width, height: 1200 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.route(`**/api/v1/incidents/${incident.id}`, (route) => route.fulfill({ json: incident }));
  await signIn(page);
  await page.goto(`/app/incidents/${incident.id}`);
}

for (const width of [360, 393]) {
  test(`an incident in progress at ${width}px`, async ({ page }) => {
    await open(page, width, OPEN);
    await expect(page.getByRole("heading", { level: 2, name: "Plex is not responding" })).toBeVisible();
    await expect(page.locator('.mc-incident__track li[aria-current="step"]')).toHaveText("Identified");
    await expect(page.locator(".mc-incident__timeline > li")).toHaveCount(2);
    await expectNoOverflow(page, `app-incident@${width}`);
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${process.env.SHOT_DIR}/incident-${width}.png` });
    }
    const axe = await new AxeBuilder({ page })
      .include(".mc-incident__hero")
      .include(".mc-incident__track")
      .include(".mc-incident__timeline")
      .analyze();
    expect(axe.violations).toEqual([]);
  });
}

test("a resolved incident", async ({ page }) => {
  await open(page, 393, RESOLVED);
  await expect(page.locator(".mc-incident__hero[data-resolved]")).toBeVisible();
  await expect(page.locator('.mc-incident__track li[aria-current="step"]')).toHaveText("Resolved");
  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${process.env.SHOT_DIR}/incident-resolved.png` });
  }
});
