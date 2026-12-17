import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PNG } from "pngjs";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
import { getCelticsPostImagePath } from "../celtics/reviewImageStorage.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";

const image = new PNG({ width: 1080, height: 1350 });
const png = PNG.sync.write(image);
image.data[0] = 255;
const replacement = PNG.sync.write(image);
const draft = { id: "espn-123", caption: "Verified draft caption" } as CelticsFinalScoreDraft;
const setup = async (t: { after: (callback: () => Promise<void>) => void }) => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-review-service-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const reviewPath = join(directory, "reviews.json");
  const imageDirectory = join(directory, "images");
  const getDraft = async (id: string) => id === draft.id ? draft : undefined;
  const service = createCelticsPostReviewService(reviewPath, imageDirectory, getDraft);
  return { directory, reviewPath, imageDirectory, getDraft, service };
};

test("review service imports the stored draft caption and retrieves only the attached image", async t => {
  const { service, reviewPath, imageDirectory, getDraft } = await setup(t);
  const result = await service.importForReview(draft.id, png, null);
  assert.equal(result.status, "saved");
  assert.ok(result.review);
  assert.equal(result.review.caption, draft.caption);
  assert.deepEqual(await service.getImageForReview(draft.id, result.review.imageSha256), png);
  assert.equal(await service.getImageForReview("espn-999", result.review.imageSha256), undefined);
  assert.equal(await service.getImageForReview(draft.id, "a".repeat(64)), undefined);
  const restarted = createCelticsPostReviewService(reviewPath, imageDirectory, getDraft);
  assert.deepEqual(await restarted.getByDraftId(draft.id), result.review);
});

test("unknown games and invalid PNGs do not create review files or images", async t => {
  const { directory, service } = await setup(t);
  await assert.rejects(service.importForReview("espn-999", png, null), /draft was not found/);
  await assert.rejects(service.importForReview(draft.id, png.subarray(0, 33), null), /damaged or incomplete/);
  assert.deepEqual(await readdir(directory), []);
  assert.deepEqual(await service.list(), []);
});

test("missing images block approval but allow marking a post as needing review", async t => {
  const { service, imageDirectory } = await setup(t);
  const created = await service.importForReview(draft.id, png, null);
  assert.ok(created.review);
  await unlink(getCelticsPostImagePath(imageDirectory, created.review.imageSha256));
  const request = { draftId: draft.id, expectedRevision: created.review.revision };
  await assert.rejects(service.decideReview({ ...request, status: "approved" }), /image is missing/);
  assert.equal((await service.getByDraftId(draft.id))?.status, "awaiting_review");
  const decision = await service.decideReview({ ...request, status: "needs_review" });
  assert.equal(decision.status, "saved");
  assert.ok("review" in decision && decision.review);
  assert.equal(decision.review.status, "needs_review");
});

test("damaged images block approval and retrieval without blocking needs-review decisions", async t => {
  const { service, imageDirectory } = await setup(t);
  const created = await service.importForReview(draft.id, png, null);
  assert.ok(created.review);
  await writeFile(getCelticsPostImagePath(imageDirectory, created.review.imageSha256), "damaged");
  await assert.rejects(service.getImageForReview(draft.id, created.review.imageSha256));
  const request = { draftId: draft.id, expectedRevision: created.review.revision };
  await assert.rejects(service.decideReview({ ...request, status: "approved" }));
  assert.equal((await service.decideReview({ ...request, status: "needs_review" })).status, "saved");
});

test("replacement resets approval and stale imports or decisions cannot overwrite it", async t => {
  const { service } = await setup(t);
  const created = await service.importForReview(draft.id, png, null);
  assert.ok(created.review);
  const approved = await service.decideReview({ draftId: draft.id, status: "approved", expectedRevision: created.review.revision });
  assert.equal(approved.status, "saved");
  assert.ok("review" in approved && approved.review);
  const changed = await service.importForReview(draft.id, replacement, approved.review.revision);
  assert.ok(changed.review);
  assert.equal(changed.review.status, "awaiting_review");
  assert.equal((await service.decideReview({ draftId: draft.id, status: "approved", expectedRevision: approved.review.revision })).status, "conflict");
  assert.equal((await service.importForReview(draft.id, png, approved.review.revision)).status, "conflict");
  assert.deepEqual(await service.getImageForReview(draft.id, changed.review.imageSha256), replacement);
  assert.equal(await service.getImageForReview(draft.id, created.review.imageSha256), undefined);
  assert.equal((await service.list()).length, 1);
});

test("decisions on missing reviews return not-found", async t => {
  const { service } = await setup(t);
  assert.deepEqual(await service.decideReview({ draftId: draft.id, status: "approved", expectedRevision: "a".repeat(64) }), { status: "not_found" });
});
