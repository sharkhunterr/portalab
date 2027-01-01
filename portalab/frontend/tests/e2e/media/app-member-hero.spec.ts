import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, MASTER, signIn } from "../support/portal";

// Issue 678 — a profile in the phone app wearing its banner, title and badges, and the looks' picker in its
// sheet, on every screen.

const WORN = {
  banner: "ocean",
  frame: "gold",
  title: { key: "t", label: "Ghost hunter" },
  badges: {
    items: ["Pioneer", "Hobbit of the Shire", "Prankster"].map((label) => ({
      key: label,
      label,
      icon: "star",
    })),
  },
};
const LOOKS = {
  banners: ["aurora", "ocean", "dusk", "forest"].map((key) => ({ key, locked: false })),
  frames: [],
  backgrounds: [],
  names: [],
  levels: [],
  titles: [],
  badges: [],
  backdrop: { unlocked: false },
  equipped: WORN,
};

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/profile-looks", (route) => route.fulfill({ json: LOOKS }));
  await page.route(`**/api/v1/community/members/${MASTER}`, (route) =>
    route.fulfill({ json: { id: MASTER, display_name: "Alex", looks: WORN, sections: [] } }),
  );
  await signIn(page);
  await page.goto("/app/me");
}

for (const [width, height] of [
  [320, 640],
  [393, 852],
  [852, 393],
  [1440, 900],
] as const) {
  test(`my looks and their picker at ${width}x${height}`, async ({ page }) => {
    await open(page, width, height);
    const name = page.locator(".mc-whohero .mc-me__name");
    await expect(name).toBeVisible({ timeout: 20_000 });
    // « me » keeps to the essentials: the title, the badges and « Customise » are on my profile
    await expect(page.getByText("Ghost hunter")).toHaveCount(0);
    await expect(page.getByText("Pioneer")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Customise" })).toHaveCount(0);
    // the banner from edge to edge, the face in its middle
    const banner = await page.locator(".mc-whohero__banner").boundingBox();
    expect([banner?.x, banner?.width]).toEqual([0, width]);
    const face = await page.locator(".mc-whohero__face").boundingBox();
    expect(Math.abs((face?.x ?? 0) + (face?.width ?? 0) / 2 - width / 2)).toBeLessThan(2);
    await expectNoOverflow(page, `app-me@${width}`);
    await page.goto(`/app/community/members/${MASTER}`);
    await expect(page.getByText("Ghost hunter")).toBeVisible();
    await expect(page.getByText("Pioneer")).toBeVisible();
    await page.getByRole("button", { name: "Customise" }).click();
    await expect(page.locator(".looks-grid__item")).toHaveCount(4);
    await expectNoOverflow(page, `app-looks@${width}`);
  });
}
