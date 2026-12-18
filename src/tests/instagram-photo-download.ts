import test from "node:test";
import assert from "node:assert/strict";
import { PNG } from "pngjs";
import { downloadInstagramPhoto } from "../instagram/photoDownload.js";

const url = "https://example.cdninstagram.com/photo.jpg?example=preserve";
const png = PNG.sync.write(new PNG({ width: 2, height: 2 }));
const responseFor = (bytes: Uint8Array, contentType: string) => new Response(Buffer.from(bytes), {
  headers: { "content-type": contentType },
});

test("photo downloader combines PNG chunks with a token-free GET and preserves URL parameters", async () => {
  const chunks = [png.subarray(0, 3), png.subarray(3, 12), png.subarray(12)];
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk);
    controller.close();
  } });
  const fetcher: typeof fetch = async (input, options) => {
    assert.equal(String(input), url);
    assert.equal(options?.method, "GET");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.credentials, "omit");
    const headers = new Headers(options?.headers);
    assert.equal(headers.get("authorization"), null);
    assert.equal(headers.get("cookie"), null);
    assert.equal(headers.get("accept"), "image/jpeg, image/png");
    assert.ok(options?.signal);
    return new Response(body, { headers: { "content-type": "image/png; charset=binary" } });
  };
  const result = await downloadInstagramPhoto(url, undefined, fetcher);
  assert.equal(result.status, "available");
  assert.ok("bytes" in result);
  assert.deepEqual(result.bytes, png);
  assert.equal(result.contentType, "image/png");
  assert.equal(body.locked, false);
});

test("photo downloader checks the signature corresponding to the declared image format", async () => {
  const jpegSignature = new Uint8Array([255, 216, 255, 224]); // Signature-only fixture; decoding belongs to the next layer.
  const jpeg = await downloadInstagramPhoto(url, undefined, async () => responseFor(jpegSignature, "IMAGE/JPEG"));
  assert.equal(jpeg.status, "available");
  for (const [bytes, type] of [[png, "image/jpeg"], [jpegSignature, "image/png"],
    [new Uint8Array([255, 216]), "image/jpeg"], [new Uint8Array(), "image/png"]] as const) {
    assert.deepEqual(await downloadInstagramPhoto(url, undefined, async () => responseFor(bytes, type)), { status: "unavailable" });
  }
});

test("photo downloader rejects untrusted URLs before fetching", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return responseFor(png, "image/png"); };
  for (const source of ["https://127.0.0.1/photo.png", "https://evilcdninstagram.com/photo.png",
    "https://cdninstagram.com.evil.example/photo.png", "http://fbcdn.net/photo.png"]) {
    assert.deepEqual(await downloadInstagramPhoto(source, undefined, fetcher), { status: "unavailable" });
  }
  assert.equal(calls, 0);
});

test("photo downloader cancels rejected HTTP or content-type bodies and never accepts a redirect", async () => {
  for (const [status, contentType] of [[403, "image/png"], [302, "image/png"], [200, "text/html"], [200, ""]] as const) {
    let cancelled = false;
    const body = new ReadableStream({ cancel() { cancelled = true; } });
    const response = new Response(body, { status, headers: { "content-type": contentType } });
    assert.deepEqual(await downloadInstagramPhoto(url, undefined, async () => response), { status: "unavailable" });
    assert.equal(cancelled, true);
    assert.equal(body.locked, false);
  }
  assert.deepEqual(await downloadInstagramPhoto(url, undefined, async () => new Response(null, { status: 204 })), { status: "unavailable" });
});

test("photo downloader enforces the streaming cap even when Content-Length understates the body", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(Buffer.alloc(10_485_761)); },
    cancel() { cancelled = true; },
  });
  const response = new Response(body, { headers: { "content-type": "image/png", "content-length": "1" } });
  assert.deepEqual(await downloadInstagramPhoto(url, undefined, async () => response), { status: "unavailable" });
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});

test("photo downloader preserves cancellation before fetching and while reading a stream", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return responseFor(png, "image/png"); };
  await assert.rejects(downloadInstagramPhoto(url, AbortSignal.abort(), fetcher), { name: "AbortError" });
  assert.equal(calls, 0);
  const abort = new AbortController();
  let cancelled = false;
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(png);
      if (++pulls === 2) abort.abort();
    },
    cancel() { cancelled = true; },
  });
  await assert.rejects(downloadInstagramPhoto(url, abort.signal,
    async () => new Response(body, { headers: { "content-type": "image/png" } })), { name: "AbortError" });
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});

test("photo downloader hides network and body-read failures", async () => {
  assert.deepEqual(await downloadInstagramPhoto(url, undefined, async () => {
    throw new Error("Synthetic private request details");
  }), { status: "unavailable" });
  const body = new ReadableStream({ start(controller) { controller.error(new Error("Synthetic body failure")); } });
  assert.deepEqual(await downloadInstagramPhoto(url, undefined,
    async () => new Response(body, { headers: { "content-type": "image/png" } })), { status: "unavailable" });
  assert.equal(body.locked, false);
});
