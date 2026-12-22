import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";
import { createGamedayService } from "../celtics/gameday/service.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";

test("fresh Gameday service instances restore the draft, approved caption and exact PNG without network access", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jarvis-gameday-restart-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = JSON.parse(
    await readFile(new URL("./fixtures/gameday.json", import.meta.url), "utf8"),
  );
  const path = join(root, "gameday-drafts.json");
  const first = createGamedayService(path, {
    fetchSchedule: async () => fixture.schedule,
    fetchScoreboard: async () => fixture.scoreboard,
    now: () => Date.parse("2026-12-21T18:00:00.000Z"),
  });
  const reviews = (getDraft: typeof first.getById) =>
    createCelticsPostReviewService(
      join(root, "gameday-reviews.json"),
      join(root, "gameday-images"),
      getDraft,
    );
  const result = await first.verify();
  assert.equal(result.status, "verified");
  if (result.status !== "verified") throw new Error("Fixture did not verify.");
  const draft = result.draft;
  const png = PNG.sync.write(new PNG({ width: 1080, height: 1350 }));
  const saved = await reviews(first.getById).importForReview(
    draft.id,
    png,
    null,
  );
  assert.equal(saved.status, "saved");
  if (saved.status !== "saved") throw new Error("Fixture did not save.");
  const decision = await reviews(first.getById).decideReview({
    draftId: draft.id,
    status: "approved",
    expectedRevision: saved.review.revision,
  });
  assert.equal(decision.status, "saved");

  const offline = async (): Promise<never> => {
    throw new Error("Restart recovery must not fetch a source.");
  };
  const restarted = createGamedayService(path, {
    fetchSchedule: offline,
    fetchScoreboard: offline,
    now: Date.now,
  });
  assert.deepEqual(await restarted.list(), [draft]);
  const restored = reviews(restarted.getById);
  const review = await restored.getByDraftId(draft.id);
  assert.ok(review);
  assert.equal(review.status, "approved");
  assert.equal(review.caption, draft.caption);
  assert.deepEqual(
    await restored.getImageForReview(draft.id, review.imageSha256),
    png,
  );
});
