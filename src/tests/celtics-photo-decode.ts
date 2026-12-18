import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { PNG } from "pngjs";
import { readPngDimensions } from "../celtics/reviewImage.js";

const png = PNG.sync.write(new PNG({ width: 4, height: 3 }));
const input = new Uint8Array([255, 216, 255, 224]);

function harness() {
  const killed: string[] = [];
  let launches = 0;
  let pixelDecodes = 0;
  let timer: (() => void) | undefined;
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: (signal: string) => { killed.push(signal); return true; },
  });
  const imports: Record<string, unknown> = {
    "node:child_process": { spawn: (executable: string, args: string[], options: object) => {
      launches++;
      assert.equal(executable, "/synthetic/python");
      assert.deepEqual(Array.from(args), ["-B", "/synthetic/decode_photo.py"]);
      assert.equal(JSON.stringify(options), '{"stdio":"pipe"}');
      return child;
    } },
    "./config.js": { celticsRendererPythonPath: "/synthetic/python", celticsPhotoDecoderWorkerPath: "/synthetic/decode_photo.py" },
    "./reviewImage.js": { readPngDimensions },
    "pngjs": { PNG: { sync: { read: (bytes: Buffer, options: { checkCRC: boolean }) => {
      pixelDecodes++;
      return PNG.sync.read(bytes, options);
    } } } },
  };
  const module = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../celtics/photoDecode.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module, exports: module.exports, Buffer, DOMException,
    require: (name: string) => { assert.ok(name in imports); return imports[name]; },
    setTimeout: (callback: () => void, ms: number) => { assert.equal(ms, 30_000); timer = callback; return 1; },
    clearTimeout: () => { timer = undefined; },
  });
  const api = module.exports as typeof import("../celtics/photoDecode.js");
  return { ...api, child, killed, launches: () => launches, pixelDecodes: () => pixelDecodes,
    timeout: () => timer?.(), hasTimer: () => !!timer };
}

test("photo decoder bridge sends raw bytes and validates combined PNG output and dimensions", async () => {
  const h = harness();
  const controller = new AbortController();
  const result = h.decodeCelticsPhoto(input, controller.signal);
  assert.deepEqual(h.child.stdin.read(), Buffer.from(input));
  assert.equal(h.child.stdin.writableEnded, true);
  h.child.stdout.emit("data", png.subarray(0, 12));
  h.child.stdout.emit("data", png.subarray(12));
  h.child.emit("close", 0);
  const decoded = await result;
  assert.deepEqual(decoded.bytes, png);
  assert.equal(decoded.contentType, "image/png");
  assert.equal(decoded.width, 4);
  assert.equal(decoded.height, 3);
  assert.equal(h.hasTimer(), false);
  controller.abort();
  assert.deepEqual(h.killed, []);
});

test("photo decoder bridge rejects empty, oversized and pre-cancelled inputs before launch", async () => {
  const h = harness();
  await assert.rejects(h.decodeCelticsPhoto(new Uint8Array()), /empty or exceeds/);
  await assert.rejects(h.decodeCelticsPhoto(new Uint8Array(10_485_761)), /10 MB/);
  await assert.rejects(h.decodeCelticsPhoto(input, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(h.launches(), 0);
});

test("photo decoder bridge rejects malformed PNGs and excessive dimensions before pixel allocation", async () => {
  for (const dimension of [16_385, 10_000]) {
    const h = harness();
    const output = Buffer.from(png);
    output.writeUInt32BE(dimension, 16);
    output.writeUInt32BE(dimension === 10_000 ? 10_000 : 3, 20);
    const result = h.decodeCelticsPhoto(input);
    h.child.stdout.emit("data", output);
    h.child.emit("close", 0);
    await assert.rejects(result, /invalid PNG/);
    assert.equal(h.pixelDecodes(), 0);
  }
  for (const output of [Buffer.from("not PNG"), png.subarray(0, 33)]) {
    const h = harness();
    const result = h.decodeCelticsPhoto(input);
    h.child.stdout.emit("data", output);
    h.child.emit("close", 0);
    await assert.rejects(result, /invalid PNG/);
    assert.equal(h.hasTimer(), false);
  }
});

test("photo decoder bridge cancels work and ignores late results", async () => {
  const h = harness();
  const controller = new AbortController();
  const result = h.decodeCelticsPhoto(input, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  h.child.stdout.emit("data", png);
  h.child.emit("close", 0);
  assert.deepEqual(h.killed, ["SIGKILL"]);
  assert.equal(h.pixelDecodes(), 0);
  assert.equal(h.hasTimer(), false);
});

test("photo decoder bridge handles timeout, output cap, nonzero exit, process and stdin failures", async () => {
  for (const mode of ["timeout", "cap", "exit", "process", "stdin"]) {
    const h = harness();
    const controller = new AbortController();
    const result = h.decodeCelticsPhoto(input, controller.signal);
    if (mode === "timeout") h.timeout();
    if (mode === "cap") h.child.stdout.emit("data", Buffer.alloc(10_485_761));
    if (mode === "exit") h.child.emit("close", 1);
    if (mode === "process") h.child.emit("error", new Error("Synthetic private error"));
    if (mode === "stdin") h.child.stdin.emit("error", new Error("Synthetic private error"));
    await assert.rejects(result, (error: Error) => !error.message.includes("private error"));
    controller.abort();
    assert.deepEqual(h.killed, ["SIGKILL"]);
    assert.equal(h.hasTimer(), false);
  }
});
