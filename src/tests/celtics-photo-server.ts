import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { RequestListener, IncomingHttpHeaders } from "node:http";
import { createWorkflowServer } from "../web/server.js";
import type { CelticsPhotoMatch } from "../celtics/photoTypes.js";

const origin = "http://127.0.0.1:3210";
const base = "/api/celtics/photos/espn-123";
const previewId = "12345678-1234-4234-8234-123456789abc";
const match: CelticsPhotoMatch = {
  gameId: "123", opponentMentioned: false,
  photo: { id: "456", postId: "789", imageUrl: "https://synthetic.cdninstagram.com/private-image",
    sourceUrl: "https://www.instagram.com/p/synthetic/", postedAt: "2026-12-17T02:00:00.000Z", caption: "Synthetic caption" },
};

function setup(mode: "normal" | "missing" | "failure" | "pending" = "normal") {
  let closing = false;
  let calls = 0;
  let activeSignal: AbortSignal | undefined;
  const photos = {
    lookup: { findForDraft: async (_id: string, signal?: AbortSignal) => {
      calls++; activeSignal = signal;
      if (mode === "failure") throw new Error("Private upstream details");
      if (mode === "pending") await new Promise<void>((_resolve, reject) => {
        signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
      });
      return { status: "available" as const, matches: [match] };
    } },
    previews: { prepareForDraft: async (_id: string, photoId: string) => {
      calls++;
      return photoId === "456" ? { status: "available" as const, preview: { id: previewId } }
        : { status: "not_found" as const };
    } },
    cache: { get: (draftId: string, id: string) => draftId === "espn-123" && id === previewId
      ? { photo: { bytes: Uint8Array.from([1, 2, 3]) } } : undefined },
  };
  type Dependencies = NonNullable<Parameters<typeof createWorkflowServer>[5]>;
  const server = createWorkflowServer({} as Parameters<typeof createWorkflowServer>[0], origin, () => closing,
    undefined, undefined, { manager: {}, service: {}, ...(mode === "missing" ? {} : { photos }) } as unknown as Dependencies);
  const listener = server.listeners("request")[0] as RequestListener;
  function start(method: string, path: string, headers: IncomingHttpHeaders = {}) {
    const incoming = Object.assign(new EventEmitter(), { method, url: path, resume() {}, headers: {
      host: "127.0.0.1:3210", ...(method === "POST" ? { origin, "x-jarvis-request": "workflow" } : {}), ...headers,
    } });
    const response = Object.assign(new EventEmitter(), {
      statusCode: 0, writableEnded: false, destroyed: false, bytes: Buffer.alloc(0), headers: {} as Record<string, string>,
      setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
      end(value: string | Buffer) { this.bytes = Buffer.from(value); this.writableEnded = true; },
    });
    const pending = listener(incoming as never, response as never) as unknown as Promise<void>;
    return { response, pending, incoming };
  }
  async function request(method: string, path: string, headers?: IncomingHttpHeaders) {
    const h = start(method, path, headers); await h.pending; return h.response;
  }
  return { start, request, calls: () => calls, signal: () => activeSignal, close: () => { closing = true; } };
}

test("photo suggestions expose public metadata without image download URLs", async () => {
  const h = setup();
  const response = await h.request("POST", `${base}/suggestions`);
  assert.equal(response.statusCode, 200);
  const result = JSON.parse(response.bytes.toString());
  assert.deepEqual(result.suggestions, [{ id: "456", draftId: "espn-123", sourceUrl: match.photo.sourceUrl,
    postedAt: match.photo.postedAt, caption: match.photo.caption, opponentMentioned: false }]);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.bytes.includes("private-image"), false);
});

test("photo routes retain host, origin and request-header protections", async () => {
  const h = setup();
  for (const headers of [{ host: "evil.example" }, { origin: "https://evil.example" }, { "x-jarvis-request": "" }]) {
    assert.equal((await h.request("POST", `${base}/suggestions`, headers)).statusCode, 403);
  }
  assert.equal(h.calls(), 0);
  assert.equal((await h.request("GET", `${base}/suggestions`)).statusCode, 405);
});

test("photo previews use candidate IDs; cached images are bound to the draft", async () => {
  const h = setup();
  assert.equal((await h.request("POST", `${base}/previews/456`)).statusCode, 200);
  assert.equal((await h.request("POST", `${base}/previews/999`)).statusCode, 404);
  const image = await h.request("GET", `${base}/images/${previewId}.png`);
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers["content-type"], "image/png");
  assert.equal(image.headers["cross-origin-resource-policy"], "same-origin");
  assert.deepEqual(image.bytes, Buffer.from([1, 2, 3]));
  assert.equal((await h.request("GET", `/api/celtics/photos/espn-999/images/${previewId}.png`)).statusCode, 404);
  assert.equal((await h.request("GET", `${base}/images/bad.png`)).statusCode, 400);
});

test("photo lookup failures are redacted and missing configuration is recoverable", async () => {
  for (const mode of ["failure", "missing"] as const) {
    const result = await setup(mode).request("POST", `${base}/suggestions`);
    assert.equal(result.statusCode, 503);
    assert.equal(result.bytes.includes("Private upstream"), false);
  }
});

test("disconnect cancels photo work and releases the concurrency guard", async () => {
  const h = setup("pending");
  const first = h.start("POST", `${base}/suggestions`);
  assert.equal((await h.request("POST", `${base}/previews/456`)).statusCode, 409);
  first.response.destroyed = true;
  first.response.emit("close");
  await first.pending;
  assert.equal(h.signal()!.aborted, true);
  assert.equal((await h.request("POST", `${base}/previews/456`)).statusCode, 200);
});

test("server shutdown cancels an active lookup", async () => {
  const h = setup("pending");
  const pending = h.start("POST", `${base}/suggestions`);
  h.close();
  await pending.pending;
  assert.equal(h.signal()!.aborted, true);
  assert.equal(pending.response.statusCode, 503);
});
