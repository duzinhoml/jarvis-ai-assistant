import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
const origin = "http://127.0.0.1:4321";
const headers = { origin, "x-jarvis-request": "workflow" };
const photo = resolve("src/web/preview-assets/demo-photo.png");
test.beforeEach(async ({ request }) => {
  await request.post("/__preview/reset", { headers });
});
async function enter(page: any) {
  await page.goto("/#/studio");
  await page.getByRole("button", { name: "Gameday", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Verify next matchup" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Verify next matchup" }).click();
  await expect(page.getByLabel("Gameday matchup")).toContainText(
    "Portland Trail Blazers",
  );
  await expect(
    page.getByRole("button", { name: "Choose a Gameday photo" }),
  ).toBeEnabled();
}
test("Gameday upload, persistence across navigation, exact renderer, review and download", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await enter(page);
  await page.getByLabel("Upload Gameday photo").setInputFiles(photo);
  await expect(
    page.getByRole("button", { name: "Prepare Gameday post", exact: true }),
  ).toBeEnabled();
  const image = await page
    .locator(".gameday-page .post-canvas img")
    .getAttribute("src");
  await page.getByRole("button", { name: "Final Score", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Celtics Studio.", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Workspace", exact: true }).click();
  await expect(page.getByLabel("Session notes")).toBeEnabled();
  await page.getByLabel("Session notes").fill("Gameday test unsaved handoff.");
  await page.getByRole("link", { name: "Studio", exact: true }).click();
  await page.getByRole("button", { name: "Gameday", exact: true }).click();
  await expect(page.locator(".gameday-page .post-canvas img")).toHaveAttribute(
    "src",
    image!,
  );
  await page
    .getByRole("button", { name: "Prepare Gameday post", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Download Gameday PNG" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    page
      .locator(".gameday-page")
      .getByRole("textbox", { name: "Post caption" }),
  ).toHaveValue(/Celtics \(21-8\) VS Trail Blazers \(17-11\)/);
  await page
    .getByRole("button", { name: "Approve Gameday post", exact: true })
    .click();
  await expect(page.locator(".gameday-page .badge").last()).toHaveText(
    "approved",
  );
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download Gameday PNG" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/gameday-espn-/);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: `tmp/${info.project.name}-gameday.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("link", { name: "Workspace", exact: true }).click();
  await expect(page.getByLabel("Session notes")).toHaveValue(
    "Gameday test unsaved handoff.",
  );
  expect(errors).toEqual([]);
});
test("Gameday opponent candidates and changed-record conflict preserve staged photo", async ({
  page,
  request,
}) => {
  await enter(page);
  await page
    .getByRole("button", { name: "Find Gameday photos", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Verify previous game" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Verify previous game" }),
  ).toHaveAttribute("href", /gameId\/900123$/);
  await expect(
    page.getByRole("button", { name: "Load Gameday preview" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load Gameday preview" }).click();
  await expect(
    page.getByRole("button", { name: "Use Gameday photo" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Use Gameday photo" }).click();
  const url = await page
    .locator(".gameday-page .post-canvas img")
    .getAttribute("src");
  await request.post("/__preview/gameday-change", { headers });
  await page
    .getByRole("button", { name: "Prepare Gameday post", exact: true })
    .click();
  await expect(page.locator(".gameday-page .feedback[role=status]")).toContainText(
    "Game details changed",
  );
  await expect(page.locator(".gameday-page .post-canvas img")).toHaveAttribute(
    "src",
    url!,
  );
  await expect(
    page.getByRole("link", { name: "Download Gameday PNG" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Prepare Gameday post", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Download Gameday PNG" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    page
      .locator(".gameday-page")
      .getByRole("textbox", { name: "Post caption" }),
  ).toHaveValue(/Celtics \(22-8\)/);
});
