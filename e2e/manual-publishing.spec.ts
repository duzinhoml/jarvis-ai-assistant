import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
const origin = "http://127.0.0.1:4321",
  headers = { origin, "x-jarvis-request": "workflow" };
const fixture = resolve("src/web/preview-assets/demo-photo.png");
test.beforeEach(async ({ request }) => {
  await request.post("/__preview/reset", { headers });
});
test("Final Score caption edits persist and publishing requires explicit approval and confirmation", async ({
  page,
  request,
}, info) => {
  await page.goto("/#/studio");
  await expect(
    page.getByRole("button", { name: "Prepare a proposal", exact: true }),
  ).toHaveCount(0);
  const caption = page.getByRole("textbox", { name: "Post caption" });
  await expect(caption).toBeEnabled();
  await caption.fill(
    "My Celtics caption ☘️\nA second line with <strong>literal text</strong>.",
  );
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeDisabled();
  await page.getByRole("link", { name: "Workspace", exact: true }).click();
  await page.getByRole("link", { name: "Studio", exact: true }).click();
  await expect(caption).toHaveValue(/My Celtics caption/);
  await page.getByRole("button", { name: "Save caption", exact: true }).click();
  await expect(
    page.getByText(
      "Caption saved. Review and approve this version before publishing.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publish to Instagram", exact: true }),
  ).toBeDisabled();
  await page.reload();
  await expect(caption).toHaveValue(/My Celtics caption/);
  await page.getByRole("button", { name: "Approve post", exact: true }).click();
  const publish = page.getByRole("button", {
    name: "Publish to Instagram",
    exact: true,
  });
  await expect(publish).toBeEnabled();
  page.once("dialog", (dialog) => dialog.dismiss());
  await publish.click();
  const id = await page.locator("#game-select").inputValue();
  expect(
    (await (await request.get(`/api/celtics/publishing/${id}`)).json())
      .publication,
  ).toBeNull();
  page.once("dialog", (dialog) => dialog.accept());
  await publish.click();
  await expect(
    page.getByRole("button", { name: "Published to Instagram", exact: true }),
  ).toBeDisabled({ timeout: 12000 });
  await expect(
    page.getByRole("link", { name: /View Instagram post/ }),
  ).toBeVisible();
  const record = (
    await (await request.get(`/api/celtics/publishing/${id}`)).json()
  ).publication;
  expect(record.caption).toContain("My Celtics caption");
  expect(record.status).toBe("published");
  await page.screenshot({
    path: `tmp/${info.project.name}-manual-publishing.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
test("uncertain publishing acknowledgement is reconciled without a second publish", async ({
  page,
  request,
}) => {
  await request.post("/__preview/publish-uncertain", { headers });
  await page.goto("/#/studio");
  await page.getByRole("button", { name: "Approve post", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Publish to Instagram", exact: true })
    .click();
  await expect(
    page.getByText(/Instagram's publishing reply was not confirmed/),
  ).toBeVisible({ timeout: 12000 });
  await expect(
    page.getByRole("button", { name: "Publish to Instagram", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Check publishing status", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Published to Instagram", exact: true }),
  ).toBeDisabled({ timeout: 12000 });
});
test("Gameday custom captions can be approved and published after facts are reverified", async ({
  page,
}, info) => {
  await page.goto("/#/studio");
  await page.getByRole("button", { name: "Gameday", exact: true }).click();
  await page
    .getByRole("button", { name: "Verify next matchup", exact: true })
    .click();
  const game = page.locator(".gameday-page");
  await expect(game.getByRole("textbox", { name: "Post caption" })).toHaveValue(
    /Celtics/,
  );
  await game.locator('input[type="file"]').setInputFiles(fixture);
  await game
    .getByRole("button", { name: "Prepare Gameday post", exact: true })
    .click();
  const caption = game.getByRole("textbox", { name: "Post caption" });
  await expect(caption).toBeEnabled({ timeout: 15000 });
  await caption.fill("My Gameday caption: Celtics basketball tonight.");
  await game.getByRole("button", { name: "Save caption", exact: true }).click();
  await expect(
    game.getByText(
      "Caption saved. Review and approve this version before publishing.",
      { exact: true },
    ),
  ).toBeVisible();
  await game
    .getByRole("button", { name: "Approve Gameday post", exact: true })
    .click();
  await expect(
    game.getByRole("button", { name: "Publish to Instagram", exact: true }),
  ).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await game
    .getByRole("button", { name: "Publish to Instagram", exact: true })
    .click();
  await expect(
    game.getByRole("button", { name: "Published to Instagram", exact: true }),
  ).toBeDisabled({ timeout: 12000 });
  await expect(caption).toHaveValue(
    "My Gameday caption: Celtics basketball tonight.",
  );
  await page.screenshot({
    path: `tmp/${info.project.name}-gameday-publishing.png`,
    fullPage: true,
  });
});
test("a caption conflict keeps the local unsaved text", async ({
  page,
  request,
}) => {
  await page.goto("/#/studio");
  const caption = page.getByRole("textbox", { name: "Post caption" });
  await expect(caption).toBeEnabled();
  const id = await page.locator("#game-select").inputValue(),
    saved = (await (await request.get(`/api/celtics/reviews/${id}`)).json())
      .review;
  await caption.fill("My unsaved local wording");
  await request.post(`/api/celtics/reviews/${id}/caption`, {
    headers,
    data: { caption: "Newer saved wording", expectedRevision: saved.revision },
  });
  await page.getByRole("button", { name: "Save caption", exact: true }).click();
  await expect(
    page.getByText(/saved post changed on another device/),
  ).toBeVisible();
  await expect(caption).toHaveValue("My unsaved local wording");
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeDisabled();
});
