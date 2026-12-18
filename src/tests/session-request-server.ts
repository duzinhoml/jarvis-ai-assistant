import { createCelticsPhotoSuggestion } from "../celtics/photoSuggestion.js";
import { parseHandoffSaveBody } from "../workflows/handoffValidation.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { createWorkflowRunManager } from "../web/runManager.js";
import { renderWorkflowPage } from "../web/page.js";
import { parseCodingSessionBody } from "../workflows/sessionRequest.js";

function harness() {
  let calls = 0;
  let shuttingDown = false;
  const manager = createWorkflowRunManager(async () => {
    calls++;
    return { status: "completed", steps: [] };
  });
  let handler!: (request: unknown, response: unknown) => Promise<void>;
  const moduleObject = { exports: {} };
  const source = transformSync(readFileSync(new URL("../web/server.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
    define: { "import.meta.url": JSON.stringify(new URL("../web/server.ts", import.meta.url).href) },
  }).code;
  runInNewContext(source, {
    module: moduleObject, exports: moduleObject.exports, URL, Buffer,
    require(name: string) {
      if (name === "../celtics/photoSuggestion.js") return { createCelticsPhotoSuggestion };
      if (name === "node:fs/promises" || name === "node:os" || name === "node:path") return {};
      if (name === "node:http") return { createServer(callback: typeof handler) { handler = callback; return {}; } };
      if (name === "node:fs") return { readFileSync: () => "/* synthetic client */" };
      if (name === "./page.js") return { renderWorkflowPage };
      if (name === "../workflows/sessionRequest.js") return { parseCodingSessionBody };
      if (name === "../workflows/handoffValidation.js") return { parseHandoffSaveBody };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  (moduleObject.exports as { createWorkflowServer: Function }).createWorkflowServer(
    manager, "http://127.0.0.1:3210", () => shuttingDown,
  );
  async function post(chunks: Buffer[], beforeEnd?: () => void, failure?: "aborted" | "error") {
    const request = Object.assign(new EventEmitter(), {
      method: "POST", url: "/api/run",
      headers: { host: "127.0.0.1:3210", origin: "http://127.0.0.1:3210", "x-jarvis-request": "workflow" },
    });
    let ends = 0;
    const response = { statusCode: 0, body: "", setHeader() {}, end(body: string) { ends++; this.body = body; } };
    const pending = handler(request, response);
    for (const chunk of chunks) request.emit("data", chunk);
    beforeEnd?.();
    if (failure === "error") request.emit("error", new Error("Synthetic private read failure"));
    else if (failure) request.emit(failure);
    else request.emit("end");
    await pending;
    assert.equal(ends, 1);
    return { status: response.statusCode, body: JSON.parse(response.body) };
  }
  return { post, calls: () => calls, shutdown: () => { shuttingDown = true; } };
}

test("start route forwards a normalized goal across split UTF-8 chunks", async () => {
  const h = harness();
  const bytes = Buffer.from(JSON.stringify({ goal: "  Practice café  " }));
  const split = bytes.indexOf(Buffer.from("é")) + 1;
  const result = await h.post([bytes.subarray(0, split), bytes.subarray(split)]);
  assert.equal(result.status, 202);
  assert.deepEqual(result.body.run.request, { goal: "Practice café" });
  assert.equal(h.calls(), 1);
});

test("start route preserves empty-body callers", async () => {
  const h = harness();
  assert.equal((await h.post([])).status, 202);
  assert.equal(h.calls(), 1);
});

test("invalid JSON, fields, and oversized bodies cannot start work", async () => {
  for (const body of ["{", '{"goal":42}', '{"extra":true}', "x".repeat(2049)]) {
    const h = harness();
    assert.equal((await h.post([Buffer.from(body)])).status, 400);
    assert.equal(h.calls(), 0);
  }
});

test("shutdown during body collection prevents admission", async () => {
  const h = harness();
  assert.equal((await h.post([Buffer.from("{}")], h.shutdown)).status, 503);
  assert.equal(h.calls(), 0);
});

test("aborted and failed body reads never start work or expose raw errors", async () => {
  for (const failure of ["aborted", "error"] as const) {
    const h = harness();
    const result = await h.post([], undefined, failure);
    assert.equal(result.status, 400);
    assert.equal(h.calls(), 0);
    assert.ok(!JSON.stringify(result.body).includes("private"));
  }
});
