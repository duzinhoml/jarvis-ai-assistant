import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { IncomingHttpHeaders, RequestListener } from "node:http";
import { PNG } from "pngjs";
import { createWorkflowServer } from "../web/server.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";

const png = PNG.sync.write(new PNG({ width: 1080, height: 1350 }));
const origin = "http://127.0.0.1:3210";
const draft = { id: "espn-123", caption: "Stored verified caption" } as CelticsFinalScoreDraft;
const path = `/api/celtics/reviews/${draft.id}/render`;

async function setup(t: { after: (fn: () => Promise<void>) => void }, mode: "normal" | "fail" | "cancel" | "unavailable" = "normal") {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-render-route-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const getDraft = async (id: string) => id === draft.id ? draft : undefined;
  const reviews = createCelticsPostReviewService(join(directory, "reviews.json"), join(directory, "images"), getDraft);
  const photos: string[] = [];
  let closing = false;
  let started!: () => void;
  const rendering = new Promise<void>(resolve => { started = resolve; });
  const server = createWorkflowServer({} as Parameters<typeof createWorkflowServer>[0], origin, () => closing,
    "https://jarvis.example.ts.net", undefined, {
      manager: {} as NonNullable<Parameters<typeof createWorkflowServer>[5]>["manager"],
      service: { getById: getDraft, list: async () => [draft], run: async () => { throw new Error("Unexpected run"); } }, reviews,
      ...(mode === "unavailable" ? {} : { renderer: {
        renderForReview: async (id: string, photoPath: string, revision: string | null, signal?: AbortSignal) => {
          photos.push(photoPath);
          assert.deepEqual(await readFile(photoPath), png);
          started();
          if (mode === "fail") throw new Error("Synthetic private path and error");
          if (mode === "cancel") await new Promise<void>((_, reject) => {
            if (signal?.aborted) reject(new Error("cancelled"));
            else signal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
          });
          return reviews.importForReview(id, png, revision);
        },
      } }),
    });
  const listener = server.listeners("request")[0] as RequestListener;
  const start = (body: Buffer = png, extra: IncomingHttpHeaders = {}, url = path) => {
    const request = Object.assign(new EventEmitter(), { method: "POST", url, headers: {
      host: "127.0.0.1:3210", origin, "x-jarvis-request": "workflow", "content-type": "image/png",
      "x-jarvis-review-revision": "none", ...extra,
    } });
    const response = Object.assign(new EventEmitter(), {
      statusCode: 0, writableEnded: false, destroyed: false, body: "",
      setHeader() {}, end(value: string) { this.body = value; this.writableEnded = true; },
    });
    const pending = Promise.resolve(listener(request as never, response as never));
    request.emit("data", body);
    request.emit("end");
    return { pending, request, response };
  };
  return { start, reviews, photos, rendering, shutdown: () => { closing = true; } };
}

test("photo render route uses a temporary photo and creates an awaiting-review record", async t => {
  const h = await setup(t);
  const r = h.start();
  await r.pending;
  assert.equal(r.response.statusCode, 200);
  const review = JSON.parse(r.response.body).review;
  assert.equal(review.status, "awaiting_review");
  assert.equal(review.caption, draft.caption);
  assert.equal(h.photos.length, 1);
  await assert.rejects(access(h.photos[0]!));
});

test("photo render route preserves the existing review when the supplied revision is stale", async t => {
  const h = await setup(t);
  const saved = await h.reviews.importForReview(draft.id, png, null);
  const r = h.start();
  await r.pending;
  assert.equal(r.response.statusCode, 409);
  assert.equal(h.photos.length, 0);
  assert.deepEqual(JSON.parse(r.response.body).review, saved.review);
});

test("photo render route rejects wrong origins, missing headers, invalid IDs, types and bytes", async t => {
  const h = await setup(t);
  for (const [body, headers, url, status] of [
    [png, { origin: "https://wrong.example" }, path, 403],
    [png, { "x-jarvis-request": "wrong" }, path, 403],
    [png, { "x-jarvis-review-revision": "bad" }, path, 400],
    [png, { "content-type": "application/json" }, path, 415],
    [Buffer.from("not a photo"), {}, path, 400],
    [Buffer.alloc(10_485_761), {}, path, 413],
    [png, {}, "/api/celtics/reviews/invalid/render", 400],
    [png, {}, "/api/celtics/reviews/espn-999/render", 404],
  ] as [Buffer, IncomingHttpHeaders, string, number][]) {
    const r = h.start(body, headers, url); await r.pending;
    assert.equal(r.response.statusCode, status);
  }
  assert.equal(h.photos.length, 0);
});

test("photo render route supports the phone origin and reports an unavailable renderer", async t => {
  const h = await setup(t);
  const remote = h.start(png, { host: "jarvis.example.ts.net", origin: "https://jarvis.example.ts.net" });
  await remote.pending;
  assert.equal(remote.response.statusCode, 200);
  const unavailable = await setup(t, "unavailable");
  const r = unavailable.start(); await r.pending;
  assert.equal(r.response.statusCode, 503);
});

test("photo render failure cleans the file, hides details, and permits retry", async t => {
  const h = await setup(t, "fail");
  for (let i = 0; i < 2; i++) {
    const r = h.start(); await r.pending;
    assert.equal(r.response.statusCode, 500);
    assert.doesNotMatch(r.response.body, /private path/);
  }
  for (const photo of h.photos) await assert.rejects(access(photo));
  assert.deepEqual(await h.reviews.list(), []);
});

test("client disconnect cancels rendering, cleans up and rejects a concurrent request", async t => {
  const h = await setup(t, "cancel");
  const r = h.start(); await h.rendering;
  const concurrent = h.start(); await concurrent.pending;
  assert.equal(concurrent.response.statusCode, 409);
  r.response.destroyed = true;
  r.response.emit("close");
  await r.pending;
  await assert.rejects(access(h.photos[0]!));
  assert.deepEqual(await h.reviews.list(), []);
});

test("server shutdown cancels an active render without creating a review", async t => {
  const h = await setup(t, "cancel");
  const r = h.start(); await h.rendering;
  h.shutdown();
  // Keep the test alive while the server's unref'd shutdown poll runs.
  const hold = setTimeout(() => {}, 1000);
  try { await r.pending; } finally { clearTimeout(hold); }
  assert.equal(r.response.statusCode, 503);
  await assert.rejects(access(h.photos[0]!));
  assert.deepEqual(await h.reviews.list(), []);
});
