import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
const origin = "http://127.0.0.1:4321";
const fixture = resolve("src/web/preview-assets/demo-photo.png");
test.beforeEach(async ({ request }) => {
  await request.post("/__preview/reset", {
    headers: { origin, "x-jarvis-request": "workflow" },
  });
});
test("Workspace and Studio layouts, artwork and responsive navigation", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Workspace.", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Session notes")).toBeEnabled();
  await page
    .getByLabel("What are you working on?")
    .fill("Review the browser redesign");
  await page
    .getByRole("button", { name: "Prepare coding session", exact: true })
    .click();
  await expect(page.locator(".run-strip")).toContainText("SESSION COMPLETED");
  await page.screenshot({
    path: `tmp/${info.project.name}-workspace.png`,
    fullPage: true,
  });
  await expect(page.locator("body")).toHaveJSProperty(
    "scrollWidth",
    await page.locator("body").evaluate(() => window.innerWidth),
  );
  await page.getByRole("link", { name: "Studio", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Celtics Studio.", exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-testid="post-canvas"] img')).toBeVisible();
  await expect(page.getByRole("link", { name: "Download PNG" })).toBeVisible();
  await page.screenshot({
    path: `tmp/${info.project.name}-studio.png`,
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
test("navigation preserves an unsaved note and staged photo", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByLabel("Session notes")).toBeEnabled();
  await page
    .getByLabel("Session notes")
    .fill("My unsaved handoff must survive navigation.");
  await page.getByRole("link", { name: "Studio", exact: true }).click();
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await page.locator("#photo-upload").setInputFiles(fixture);
  await expect(
    page.getByText("demo-photo.png", { exact: true }).last(),
  ).toBeVisible();
  const image = await page
    .locator('[data-testid="post-canvas"] img')
    .getAttribute("src");
  await page.getByRole("link", { name: "Workspace", exact: true }).click();
  await expect(page.getByLabel("Session notes")).toHaveValue(
    "My unsaved handoff must survive navigation.",
  );
  await page.getByRole("link", { name: "Studio", exact: true }).click();
  await expect(page.locator('[data-testid="post-canvas"] img')).toHaveAttribute(
    "src",
    image!,
  );
  await expect(
    page.getByRole("button", { name: "Prepare post", exact: true }),
  ).toBeEnabled();
});
test("watcher update adds the new game without refreshing, switching, or clearing a photo", async ({
  page,
}) => {
  await page.goto("/#/studio");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await page.locator("#photo-upload").setInputFiles(fixture);
  await expect(
    page.getByRole("button", { name: "Prepare post", exact: true }),
  ).toBeEnabled();
  const image = await page
    .locator('[data-testid="post-canvas"] img')
    .getAttribute("src");
  const selected = await page
    .getByLabel("Verified game", { exact: true })
    .inputValue();
  await page.evaluate(async () => {
    await fetch("/__preview/game", {
      method: "POST",
      headers: { "x-jarvis-request": "workflow" },
    });
  });
  await expect(page.locator("#game-select option")).toHaveCount(3, {
    timeout: 15000,
  });
  await expect(page.getByLabel("Verified game", { exact: true })).toHaveValue(
    selected,
  );
  await expect(page.locator('[data-testid="post-canvas"] img')).toHaveAttribute(
    "src",
    image!,
  );
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Prepare post", exact: true }),
  ).toBeEnabled();
});
test("an untouched Studio automatically selects the newest watcher game", async ({
  page,
}) => {
  await page.goto("/#/studio");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await expect(page.locator("#game-select")).toHaveValue("espn-401910098");
  await page.evaluate(async () => {
    await fetch("/__preview/game", {
      method: "POST",
      headers: { "x-jarvis-request": "workflow" },
    });
  });
  await expect(page.locator("#game-select")).toHaveValue("espn-401910117", {
    timeout: 15000,
  });
  await expect(page.locator(".match-summary")).toContainText("WAS");
});

test("the newest game is selected on startup and an explicit older choice stays selected", async ({
  page,
  request,
}) => {
  await request.post("/__preview/game", {
    headers: { origin, "x-jarvis-request": "workflow" },
  });
  await page.goto("/#/studio");
  await expect(page.locator("#game-select")).toHaveValue("espn-401910117");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await page.locator("#game-select").selectOption("espn-401910098");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  const nextPoll = page.waitForResponse((response) =>
    response.url().endsWith("/api/celtics/watcher"),
  );
  await nextPoll;
  await expect(page.locator("#game-select")).toHaveValue("espn-401910098");
});

test("prepare, review, caption copy and PNG download remain manual", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          document.documentElement.dataset.copiedCaption = value;
        },
      },
    });
  });
  await page.goto("/#/studio");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await page.locator("#photo-upload").setInputFiles(fixture);
  await page.getByRole("button", { name: "Prepare post", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByText("awaiting review", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Approve post", exact: true }).click();
  await expect(page.getByText("approved", { exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download PNG" }).click();
  expect((await download).suggestedFilename()).toMatch(
    /celtics-hustle-espn-.*\.png$/,
  );
  expect(
    await page.getByRole("textbox", { name: "Post caption" }).inputValue(),
  ).not.toContain("https://");
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  expect(
    await page.evaluate(() => document.documentElement.dataset.copiedCaption),
  ).toBe(
    await page.getByRole("textbox", { name: "Post caption" }).inputValue(),
  );
});
test("handoff conflict preserves local text until explicitly resolved", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByLabel("Session notes")).toBeEnabled();
  await page
    .getByLabel("Session notes")
    .fill("My local note that must survive a conflict.");
  await page.evaluate(async () => {
    await fetch("/__preview/handoff-conflict", {
      method: "POST",
      headers: { "x-jarvis-request": "workflow" },
    });
  });
  await page.getByRole("button", { name: "Save handoff", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Newer handoff found" }),
  ).toBeVisible();
  await expect(page.getByLabel("Session notes")).toHaveValue(
    "My local note that must survive a conflict.",
  );
  await page.getByRole("button", { name: "Keep my edits" }).click();
  await page.getByRole("button", { name: "Save handoff", exact: true }).click();
  await expect(
    page.getByText("Handoff saved. Ready for your next session."),
  ).toBeVisible();
});
test("photo discovery stays usable and local upload survives a source failure", async ({
  page,
}) => {
  await page.goto("/#/studio");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await page.locator("#photo-upload").setInputFiles(fixture);
  await page
    .getByRole("button", { name: "From @celtics", exact: true })
    .click();
  await page.route("**/api/celtics/photos/*/suggestions", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  await page.getByRole("button", { name: "Find photos", exact: true }).click();
  await expect(
    page.getByText(
      "Photos could not be found. Retry or upload your own game photo.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Prepare post", exact: true }),
  ).toBeEnabled();
  await page.unroute("**/api/celtics/photos/*/suggestions");
  await page.getByRole("button", { name: "Find photos", exact: true }).click();
  await page.getByRole("button", { name: "Load preview", exact: true }).click();
  await page
    .getByRole("button", { name: "Use this photo", exact: true })
    .click();
  await expect(
    page.getByText("Selected @celtics photo", { exact: true }),
  ).toBeVisible();
});

test("a coding-session run can be cancelled without resuming an old briefing", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Prepare coding session", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Prepare coding session", exact: true })
    .click();
  await page.getByRole("button", { name: "Cancel run", exact: true }).click();
  await expect(page.locator(".run-strip")).toContainText("SESSION CANCELLED");
});

test("a conflicting post write preserves the staged photo and never approves it", async ({
  page,
}) => {
  await page.goto("/#/studio");
  await expect(page.locator("#photo-upload")).toBeEnabled();
  await page.locator("#photo-upload").setInputFiles(fixture);
  await expect(
    page.getByRole("button", { name: "Prepare post", exact: true }),
  ).toBeEnabled();
  const photo = await page
    .locator('[data-testid="post-canvas"] img')
    .getAttribute("src");
  await page.route("**/api/celtics/reviews/*/render", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: '{"status":"conflict"}',
    }),
  );
  await page.getByRole("button", { name: "Prepare post", exact: true }).click();
  await expect(
    page.getByText(/Another device changed this review/),
  ).toBeVisible();
  await expect(page.locator('[data-testid="post-canvas"] img')).toHaveAttribute(
    "src",
    photo!,
  );
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Prepare post", exact: true }),
  ).toBeEnabled();
});

test("a failed saved-image refresh blocks approval until a successful retry", async ({
  page,
}) => {
  await page.goto("/#/studio");
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeEnabled();
  await page.route("**/api/celtics/reviews/*/images/*.png", (route) =>
    route.fulfill({ status: 503, body: "" }),
  );
  await page
    .getByRole("button", { name: "Refresh review", exact: true })
    .click();
  await expect(
    page.getByText("Review refresh failed. Your staged photo is still here."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeDisabled();
  await page.unroute("**/api/celtics/reviews/*/images/*.png");
  await page
    .getByRole("button", { name: "Refresh review", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Approve post", exact: true }),
  ).toBeEnabled();
});
