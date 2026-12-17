import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCelticsPostReviewStore } from "../celtics/reviewStore.js";

const setup = async (t: { after: (callback: () => Promise<void>) => void }) => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-review-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "reviews.json");
  return { path, store: createCelticsPostReviewStore(path) };
};
const request = (draftId = "espn-123") => ({
  draftId, imageSha256: "a".repeat(64), caption: "Test caption", expectedRevision: null as string | null,
});

test("review store starts empty, persists a review, and supports lookup after restart", async t => {
  const { path, store } = await setup(t);
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.getByDraftId("espn-123"), undefined);
  const saved = await store.saveForReview(request());
  assert.equal(saved.status, "saved");
  assert.ok(saved.review);
  assert.equal(saved.review.status, "awaiting_review");
  assert.match(saved.review.revision, /^[a-f0-9]{64}$/);
  assert.equal(new Date(saved.review.updatedAt).toISOString(), saved.review.updatedAt);
  assert.deepEqual(await createCelticsPostReviewStore(path).getByDraftId("espn-123"), saved.review);
});

test("a decision requires the current revision and generates a new one", async t => {
  const { store } = await setup(t);
  const created = await store.saveForReview(request());
  assert.ok(created.review);
  const approved = await store.setStatusIfCurrent({ draftId: "espn-123", status: "approved", expectedRevision: created.review.revision });
  assert.equal(approved.status, "saved");
  assert.ok("review" in approved && approved.review);
  assert.equal(approved.review.status, "approved");
  assert.notEqual(approved.review.revision, created.review.revision);
  const stale = await store.setStatusIfCurrent({ draftId: "espn-123", status: "needs_review", expectedRevision: created.review.revision });
  assert.equal(stale.status, "conflict");
  assert.deepEqual(await store.getByDraftId("espn-123"), approved.review);
  const needsReview = await store.setStatusIfCurrent({ draftId: "espn-123", status: "needs_review", expectedRevision: approved.review.revision });
  assert.equal(needsReview.status, "saved");
  assert.ok("review" in needsReview && needsReview.review);
  assert.equal(needsReview.review.status, "needs_review");
});

test("reimport preserves a decision, but changing either the image or caption resets it", async t => {
  const { path, store } = await setup(t);
  const created = await store.saveForReview(request());
  assert.ok(created.review);
  const approved = await store.setStatusIfCurrent({ draftId: "espn-123", status: "approved", expectedRevision: created.review.revision });
  assert.ok("review" in approved && approved.review);
  const before = await readFile(path, "utf8");
  const same = await store.saveForReview({ ...request(), expectedRevision: approved.review.revision });
  assert.equal(same.status, "existing");
  assert.deepEqual(same.review, approved.review);
  assert.equal(await readFile(path, "utf8"), before);
  const image = await store.saveForReview({ ...request(), imageSha256: "b".repeat(64), expectedRevision: approved.review.revision });
  assert.equal(image.status, "saved");
  assert.ok(image.review);
  assert.equal(image.review.status, "awaiting_review");
  const approvedAgain = await store.setStatusIfCurrent({ draftId: "espn-123", status: "approved", expectedRevision: image.review.revision });
  assert.ok("review" in approvedAgain && approvedAgain.review);
  const caption = await store.saveForReview({ ...request(), imageSha256: "b".repeat(64), caption: "Changed caption", expectedRevision: approvedAgain.review.revision });
  assert.ok(caption.review);
  assert.equal(caption.review.status, "awaiting_review");
  assert.equal((await store.list()).length, 1);
});

test("concurrent requests serialize and stale replacements cannot overwrite current work", async t => {
  const { store } = await setup(t);
  const first = store.saveForReview(request());
  const duplicate = store.saveForReview({ ...request(), caption: "Stale replacement" });
  const anotherGame = store.saveForReview(request("espn-456"));
  const listing = store.list();
  const [a, b, c] = await Promise.all([first, duplicate, anotherGame]);
  assert.equal(a.status, "saved");
  assert.equal(b.status, "conflict");
  assert.equal(c.status, "saved");
  assert.equal((await listing).length, 2);
  assert.equal((await store.getByDraftId("espn-123"))?.caption, "Test caption");
});

test("missing reviews and invalid inputs cannot create or approve records", async t => {
  const { store } = await setup(t);
  assert.equal((await store.setStatusIfCurrent({ draftId: "espn-123", status: "approved", expectedRevision: "a".repeat(64) })).status, "not_found");
  assert.equal((await store.saveForReview({ ...request(), expectedRevision: "a".repeat(64) })).status, "conflict");
  for (const invalid of [null, {}, { ...request(), status: "approved" }, { ...request(), imageSha256: "bad" }, { ...request(), caption: " " }]) {
    await assert.rejects(store.saveForReview(invalid));
  }
  for (const status of ["awaiting_review", "invalid", null]) {
    await assert.rejects(store.setStatusIfCurrent({ draftId: "espn-123", status, expectedRevision: "a".repeat(64) }));
  }
  assert.deepEqual(await store.list(), []);
});

test("failed operations preserve corrupt storage and do not poison the save queue", async t => {
  const { path, store } = await setup(t);
  await writeFile(path, "invalid JSON");
  await assert.rejects(store.saveForReview(request()));
  assert.equal(await readFile(path, "utf8"), "invalid JSON");
  await writeFile(path, JSON.stringify({ version: 1, reviews: [] }));
  assert.equal((await store.saveForReview(request())).status, "saved");
});

test("cancelled saves do not write and later operations still succeed", async t => {
  const { store } = await setup(t);
  const controller = new AbortController();
  const cancelled = store.saveForReview(request(), controller.signal);
  controller.abort();
  await assert.rejects(cancelled);
  assert.deepEqual(await store.list(), []);
  assert.equal((await store.saveForReview(request())).status, "saved");
});

test("request and returned-object changes cannot mutate queued or persisted reviews", async t => {
  const { store } = await setup(t);
  const input = request();
  const operation = store.saveForReview(input);
  input.caption = "Mutated input";
  const saved = await operation;
  assert.ok(saved.review);
  assert.equal(saved.review.caption, "Test caption");
  saved.review.caption = "Mutated output";
  assert.equal((await store.getByDraftId("espn-123"))?.caption, "Test caption");
});
