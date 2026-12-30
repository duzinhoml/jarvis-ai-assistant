import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCelticsPostReviewStore } from "../celtics/reviewStore.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
async function harness() {
  const dir = await mkdtemp(join(tmpdir(), "caption-test-"));
  const path = join(dir, "reviews.json"),
    store = createCelticsPostReviewStore(path);
  const r = await store.saveForReview({
    draftId: "espn-123",
    imageSha256: "a".repeat(64),
    caption: "Original generated caption",
    expectedRevision: null,
  });
  assert.notEqual(r.status, "conflict");
  const review = r.review!;
  await store.setStatusIfCurrent({
    draftId: review.draftId,
    status: "approved",
    expectedRevision: review.revision,
  });
  const approved = (await store.getByDraftId(review.draftId))!;
  return {
    dir,
    path,
    store,
    approved,
    close: () => rm(dir, { recursive: true, force: true }),
  };
}
test("editing an approved caption preserves image, original facts and resets approval", async () => {
  const h = await harness();
  try {
    const result = await h.store.saveCaptionIfCurrent({
      draftId: "espn-123",
      caption: "My edited caption ☘️\nSecond line.",
      expectedRevision: h.approved.revision,
    });
    assert.equal(result.status, "saved");
    assert.ok("review" in result && result.review);
    assert.equal(result.review.imageSha256, h.approved.imageSha256);
    assert.equal(result.review.status, "awaiting_review");
    assert.equal(result.review.sourceCaption, h.approved.caption);
    assert.notEqual(result.review.revision, h.approved.revision);
    const restarted = createCelticsPostReviewStore(h.path);
    assert.equal(
      (await restarted.getByDraftId("espn-123"))?.caption,
      "My edited caption ☘️\nSecond line.",
    );
  } finally {
    await h.close();
  }
});
test("stale concurrent caption writes cannot replace a newer edit", async () => {
  const h = await harness();
  try {
    const results = await Promise.all(
      ["First edit", "Second edit"].map((caption) =>
        h.store.saveCaptionIfCurrent({
          draftId: "espn-123",
          caption,
          expectedRevision: h.approved.revision,
        }),
      ),
    );
    assert.equal(results.filter((r) => r.status === "saved").length, 1);
    assert.equal(results.filter((r) => r.status === "conflict").length, 1);
  } finally {
    await h.close();
  }
});
test("saving the same caption leaves approval intact", async () => {
  const h = await harness();
  try {
    const r = await h.store.saveCaptionIfCurrent({
      draftId: "espn-123",
      caption: h.approved.caption,
      expectedRevision: h.approved.revision,
    });
    assert.equal(r.status, "existing");
    assert.ok("review" in r && r.review);
    assert.equal(r.review.status, "approved");
    assert.equal(r.review.revision, h.approved.revision);
  } finally {
    await h.close();
  }
});
for (const caption of ["", " ", "x".repeat(2201), "bad\u0000text"])
  test(`invalid caption (${caption.length} chars) cannot change a saved review`, async () => {
    const h = await harness();
    try {
      await assert.rejects(
        h.store.saveCaptionIfCurrent({
          draftId: "espn-123",
          caption,
          expectedRevision: h.approved.revision,
        }),
      );
      assert.deepEqual(await h.store.getByDraftId("espn-123"), h.approved);
    } finally {
      await h.close();
    }
  });
test("repeated edits retain the original generated caption", async () => {
  const h = await harness();
  try {
    await h.store.saveCaptionIfCurrent({
      draftId: "espn-123",
      caption: "One",
      expectedRevision: h.approved.revision,
    });
    const first = (await h.store.getByDraftId("espn-123"))!;
    await h.store.saveCaptionIfCurrent({
      draftId: "espn-123",
      caption: "Two",
      expectedRevision: first.revision,
    });
    assert.equal(
      (await h.store.getByDraftId("espn-123"))?.sourceCaption,
      h.approved.caption,
    );
  } finally {
    await h.close();
  }
});
test("replacing an image preserves the edited caption when verified facts are unchanged", async () => {
  const h = await harness();
  try {
    const image = await readFile(
      new URL("../web/preview-assets/demo-post.png", import.meta.url),
    );
    const service = createCelticsPostReviewService(
      h.path,
      join(h.dir, "images"),
      async () => ({ id: "espn-123", caption: h.approved.caption }),
    );
    await service.saveCaption({
      draftId: "espn-123",
      caption: "My custom wording",
      expectedRevision: h.approved.revision,
    });
    const current = (await service.getByDraftId("espn-123"))!;
    const r = await service.importForReview(
      "espn-123",
      image,
      current.revision,
    );
    assert.ok("review" in r && r.review);
    assert.equal(r.review.caption, "My custom wording");
    assert.equal(r.review.sourceCaption, h.approved.caption);
  } finally {
    await h.close();
  }
});

test("a changed generated binding cannot reuse an old approval even when image and visible caption match", async () => {
  const h = await harness();
  try {
    await h.store.saveCaptionIfCurrent({
      draftId: "espn-123",
      caption: "New generated caption",
      expectedRevision: h.approved.revision,
    });
    const edited = (await h.store.getByDraftId("espn-123"))!;
    await h.store.setStatusIfCurrent({
      draftId: "espn-123",
      status: "approved",
      expectedRevision: edited.revision,
    });
    const approved = (await h.store.getByDraftId("espn-123"))!;
    const saved = await h.store.saveForReview({
      draftId: "espn-123",
      imageSha256: approved.imageSha256,
      caption: approved.caption,
      expectedRevision: approved.revision,
    });
    assert.equal(saved.status, "saved");
    assert.ok(saved.review);
    assert.equal(saved.review.status, "awaiting_review");
    assert.equal(saved.review.sourceCaption, undefined);
  } finally {
    await h.close();
  }
});
