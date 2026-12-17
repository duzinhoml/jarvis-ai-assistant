import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";
import type { CelticsRenderInput } from "../celtics/renderTypes.js";
import type { CelticsPostReviewSaveOutcome } from "../celtics/reviewStore.js";

const draft = { id: "espn-123" } as CelticsFinalScoreDraft;
const png = new Uint8Array([1, 2, 3]);

function setup(render: (input: CelticsRenderInput, signal?: AbortSignal) => Promise<{ png: Uint8Array }>) {
  const module = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../celtics/renderReviewService.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module, exports: module.exports,
    require: (name: string) => {
      assert.equal(name, "./render.js");
      return { renderCelticsPost: render };
    },
  });
  const api = module.exports as typeof import("../celtics/renderReviewService.js");
  const imports: unknown[][] = [];
  const outcome = { status: "conflict" } as CelticsPostReviewSaveOutcome;
  const service = api.createCelticsRenderReviewService({
    getDraft: async id => id === draft.id ? draft : undefined,
    importForReview: async (...args) => { imports.push(args); return outcome; },
  });
  return { service, imports, outcome };
}

test("render review service forwards the saved draft, photo, signal, PNG and revision", async () => {
  const controller = new AbortController();
  const h = setup(async (input, signal) => {
    assert.equal(input.draft, draft);
    assert.equal(input.photoPath, "/synthetic/photo.png");
    assert.equal(signal, controller.signal);
    return { png };
  });
  const result = await h.service.renderForReview(draft.id, "/synthetic/photo.png", "a".repeat(64), controller.signal);
  assert.equal(result, h.outcome); // A conflict must not be treated as saved/approved.
  assert.deepEqual(h.imports, [[draft.id, png, "a".repeat(64)]]);
});

test("render review service rejects an unknown draft without rendering or saving", async () => {
  let renders = 0;
  const h = setup(async () => { renders++; return { png }; });
  await assert.rejects(h.service.renderForReview("espn-999", "/synthetic/photo.png", null), /draft was not found/);
  assert.equal(renders, 0);
  assert.deepEqual(h.imports, []);
});

test("render review service does not save after a renderer failure", async () => {
  const failure = new Error("Synthetic rendering failure");
  const h = setup(async () => { throw failure; });
  await assert.rejects(h.service.renderForReview(draft.id, "/synthetic/photo.png", null), error => error === failure);
  assert.deepEqual(h.imports, []);
});

test("render review service does not render or save a pre-cancelled request", async () => {
  let renders = 0;
  const h = setup(async () => { renders++; return { png }; });
  await assert.rejects(h.service.renderForReview(draft.id, "/synthetic/photo.png", null, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(renders, 0);
  assert.deepEqual(h.imports, []);
});

test("render review service checks cancellation again before starting storage", async () => {
  const controller = new AbortController();
  const h = setup(async () => { controller.abort(); return { png }; });
  await assert.rejects(h.service.renderForReview(draft.id, "/synthetic/photo.png", null, controller.signal), { name: "AbortError" });
  assert.deepEqual(h.imports, []);
});
