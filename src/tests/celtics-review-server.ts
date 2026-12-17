import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingHttpHeaders, RequestListener } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PNG } from "pngjs";
import { createWorkflowServer } from "../web/server.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";

const origin = "http://127.0.0.1:3210";
const host = "127.0.0.1:3210";
const remoteOrigin = "https://jarvis.example.ts.net";
const png = PNG.sync.write(new PNG({ width: 1080, height: 1350 }));
const draft = { id: "espn-123", caption: "Verified caption" } as CelticsFinalScoreDraft;
const base = `/api/celtics/reviews/${draft.id}`;

const setup = async (t: { after: (callback: () => Promise<void>) => void }, unavailable = false) => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-review-server-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const getDraft = async (id: string) => id === draft.id ? draft : undefined;
  const reviews = createCelticsPostReviewService(join(directory, "reviews.json"), join(directory, "images"), getDraft);
  let closing = false;
  const server = createWorkflowServer({} as Parameters<typeof createWorkflowServer>[0], origin, () => closing, remoteOrigin,
    undefined, { manager: {} as NonNullable<Parameters<typeof createWorkflowServer>[5]>["manager"],
      service: { getById: getDraft, list: async () => [draft], run: async () => { throw new Error("Unexpected workflow execution"); } },
      ...(unavailable ? {} : { reviews }),
    });
  const listener = server.listeners("request")[0] as RequestListener;

  const request = async (method: string, path: string, body?: Buffer | string,
    headers: IncomingHttpHeaders = {}, failure?: "aborted" | "error", beforeEnd?: () => void) => {
    const incoming = Object.assign(new EventEmitter(), { method, url: path, headers: {
      host, ...(method === "POST" ? { origin, "x-jarvis-request": "workflow" } : {}), ...headers,
    } });
    const response = {
      statusCode: 0, headers: {} as Record<string, string>, bytes: Buffer.alloc(0), ends: 0,
      setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
      end(value: string | Buffer) { this.ends++; this.bytes = Buffer.from(value); },
    };
    const pending = listener(incoming as unknown as Parameters<RequestListener>[0], response as unknown as Parameters<RequestListener>[1]);
    if (body !== undefined) incoming.emit("data", Buffer.from(body));
    beforeEnd?.();
    if (failure === "error") incoming.emit("error", new Error("Synthetic private transport details"));
    else incoming.emit(failure ?? "end");
    await pending;
    assert.equal(response.ends, 1);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["access-control-allow-origin"], undefined);
    return { status: response.statusCode, headers: response.headers, bytes: response.bytes,
      json: response.headers["content-type"]?.startsWith("application/json") ? JSON.parse(response.bytes.toString()) : undefined };
  };
  const upload = (revision = "none", bytes = png, extraHeaders: IncomingHttpHeaders = {}) =>
    request("POST", `${base}/image`, bytes, { "content-type": "image/png", "x-jarvis-review-revision": revision, ...extraHeaders });
  const decide = (expectedRevision: string, status = "approved", headers: IncomingHttpHeaders = {}) =>
    request("POST", `${base}/decision`, JSON.stringify({ expectedRevision, status }), headers);
  return { request, upload, decide, reviews, close: () => { closing = true; } };
};

test("review routes import a PNG and return its review and exact bytes", async t => {
  const h = await setup(t);
  const script = await h.request("GET", "/review-client.js");
  assert.equal(script.status, 200);
  assert.equal(script.headers["content-type"], "text/javascript; charset=utf-8");
  assert.deepEqual((await h.request("GET", "/api/celtics/reviews")).json, { reviews: [] });
  assert.deepEqual((await h.request("GET", base)).json, { review: null });
  const saved = await h.upload();
  assert.equal(saved.status, 200);
  assert.equal(saved.json.review.caption, draft.caption);
  assert.equal(saved.json.review.status, "awaiting_review");
  const loaded = await h.request("GET", base);
  assert.deepEqual(loaded.json.review, saved.json.review);
  const image = await h.request("GET", `${base}/images/${saved.json.review.imageSha256}.png`);
  assert.equal(image.status, 200);
  assert.equal(image.headers["content-type"], "image/png");
  assert.equal(image.headers["cross-origin-resource-policy"], "same-origin");
  assert.deepEqual(image.bytes, png);
});

test("review routes support the configured phone origin and reject stale decisions", async t => {
  const h = await setup(t);
  const remote = { host: "jarvis.example.ts.net", origin: remoteOrigin };
  const saved = await h.upload("none", png, remote);
  assert.equal(saved.status, 200);
  const revision = saved.json.review.revision;
  const approved = await h.decide(revision, "approved", remote);
  assert.equal(approved.status, 200);
  assert.equal(approved.json.review.status, "approved");
  assert.equal((await h.decide(revision, "needs_review", remote)).status, 409);
  assert.equal((await h.upload(revision)).status, 409);
  const same = await h.upload(approved.json.review.revision);
  assert.equal(same.json.status, "existing");
  assert.equal(same.json.review.status, "approved");
  assert.equal((await h.request("GET", base, undefined, { host: "jarvis.example.ts.net" })).status, 200);
});

test("PNG uploads reject missing revisions, wrong content types, empty or damaged data, and oversize bodies", async t => {
  const h = await setup(t);
  assert.equal((await h.request("POST", `${base}/image`, png, { "content-type": "image/png" })).status, 400);
  assert.equal((await h.upload("none", png, { "content-type": "image/jpeg" })).status, 415);
  assert.equal((await h.upload("none", Buffer.alloc(0))).status, 400);
  const invalid = await h.upload("none", png.subarray(0, 33));
  assert.equal(invalid.status, 400);
  assert.match(invalid.json.error, /damaged or incomplete/);
  assert.equal((await h.upload("none", Buffer.alloc(10_485_761))).status, 413);
  assert.deepEqual(await h.reviews.list(), []);
});

test("interrupted uploads and shutdown after body receipt do not import files", async t => {
  const h = await setup(t);
  const headers = { "content-type": "image/png", "x-jarvis-review-revision": "none" };
  for (const failure of ["aborted", "error"] as const) {
    assert.equal((await h.request("POST", `${base}/image`, png, headers, failure)).status, 400);
  }
  assert.equal((await h.request("POST", `${base}/image`, png, headers, undefined, h.close)).status, 503);
  assert.deepEqual(await h.reviews.list(), []);
});

test("decision bodies reject extra fields, invalid statuses, and missing revisions", async t => {
  const h = await setup(t);
  const created = await h.upload();
  for (const body of ["{", "null", "[]", JSON.stringify({ status: "approved" }), JSON.stringify({ status: "awaiting_review", expectedRevision: created.json.review.revision }),
    JSON.stringify({ status: "approved", expectedRevision: created.json.review.revision, caption: "Injected caption" })]) {
    assert.equal((await h.request("POST", `${base}/decision`, body)).status, 400);
  }
  assert.equal((await h.reviews.getByDraftId(draft.id))?.status, "awaiting_review");
});

test("review routes preserve host, origin, and workflow-header protections", async t => {
  const h = await setup(t);
  assert.equal((await h.request("GET", base, undefined, { host: "untrusted.example" })).status, 403);
  assert.equal((await h.upload("none", png, { origin: "https://untrusted.example" })).status, 403);
  assert.equal((await h.upload("none", png, { "x-jarvis-request": undefined })).status, 403);
  assert.equal((await h.upload("none", png, { host: "jarvis.example.ts.net", origin })).status, 403);
  assert.deepEqual(await h.reviews.list(), []);
});

test("review routes distinguish unavailable services, missing games/reviews/images, and invalid identifiers", async t => {
  const absent = await setup(t, true);
  assert.equal((await absent.request("GET", base)).status, 503);
  const h = await setup(t);
  assert.equal((await h.request("GET", "/api/celtics/reviews/bad-id")).status, 400);
  assert.equal((await h.request("GET", `${base}/images/bad.png`)).status, 400);
  assert.equal((await h.request("GET", "/api/celtics/reviews/espn-999")).status, 404);
  assert.equal((await h.request("GET", `${base}/images/${"a".repeat(64)}.png`)).status, 404);
  assert.equal((await h.decide("a".repeat(64))).status, 404);
  assert.equal((await h.request("POST", "/api/celtics/reviews/espn-999/image", png,
    { "content-type": "image/png", "x-jarvis-review-revision": "none" })).status, 404);
});

test("review route errors do not expose private exception details", async t => {
  const h = await setup(t);
  const fail = async (): Promise<never> => { throw new Error("Synthetic private file contents and paths"); };
  h.reviews.list = fail;
  h.reviews.importForReview = fail;
  h.reviews.decideReview = fail;
  h.reviews.getImageForReview = fail;
  for (const result of [await h.request("GET", "/api/celtics/reviews"), await h.upload(), await h.decide("a".repeat(64)),
    await h.request("GET", `${base}/images/${"a".repeat(64)}.png`)]) {
    assert.equal(result.status, 500);
    assert.doesNotMatch(result.bytes.toString(), /Synthetic|contents and paths/);
  }
});
