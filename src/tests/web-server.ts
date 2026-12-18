import { createCelticsPhotoSuggestion } from "../celtics/photoSuggestion.js";
import { getHandoffRevision } from "../workflows/handoffRevision.js";
import type { CodingSessionHandoffSaveRequest } from "../workflows/handoffTypes.js";
import { EventEmitter } from "node:events";
import { parseCodingSessionBody } from "../workflows/sessionRequest.js";
import { parseHandoffSaveBody } from "../workflows/handoffValidation.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { RequestListener, IncomingHttpHeaders } from "node:http";
import { transformSync } from "esbuild";
import { createWorkflowRunManager } from "../web/runManager.js";
import { renderWorkflowPage } from "../web/page.js";
import type { WorkflowResult } from "../workflows/types.js";
import { createCelticsDraftRunManager } from "../celtics/runManager.js";
import type { CelticsDraftWorkflowOutcome } from "../celtics/types.js";
import { buildCelticsFinalScoreDraft } from "../celtics/draft.js";

const origin = "http://127.0.0.1:3210";
const host = "127.0.0.1:3210";
type TestHandoffStore = Pick<ReturnType<typeof import("../workflows/handoffStore.js").createCodingSessionHandoffStore>, "load"> & { save: (content: unknown) => Promise<import("../workflows/handoffTypes.js").CodingSessionHandoff> } & Partial<Pick<ReturnType<typeof import("../workflows/handoffStore.js").createCodingSessionHandoffStore>, "loadSnapshot" | "saveIfCurrent">>;

function harness(configuredOrigin = origin, isShuttingDown = () => false, remoteOrigin?: string,
  handoffStore?: TestHandoffStore,
  celtics?: Parameters<typeof import("../web/server.js").createWorkflowServer>[5]) {
  let finish!: (result: WorkflowResult) => void;
  let signal: AbortSignal | undefined;
  let calls = 0;
  const manager = createWorkflowRunManager(async requestSignal => {
    calls++;
    signal = requestSignal;
    return new Promise<WorkflowResult>(resolve => { finish = resolve; });
  });
  let listener!: RequestListener;
  const moduleObject = { exports: {} };
  const compiled = transformSync(readFileSync(new URL("../web/server.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
    define: { "import.meta.url": JSON.stringify(new URL("../web/server.ts", import.meta.url).href) },
  }).code;
  runInNewContext(compiled, {
    module: moduleObject, exports: moduleObject.exports, URL, Buffer,
    require(name: string) {
      if (name === "../celtics/photoSuggestion.js") return { createCelticsPhotoSuggestion };
      if (name === "node:fs/promises" || name === "node:os" || name === "node:path") return {};
      if (name === "../workflows/sessionRequest.js") return { parseCodingSessionBody };
      if (name === "../workflows/handoffValidation.js") return { parseHandoffSaveBody };
      if (name === "./page.js") return { renderWorkflowPage };
      if (name === "node:fs") return {
        readFileSync(file: URL, encoding: string) {
          assert.equal(file.href, new URL("../web/client.js", import.meta.url).href);
          assert.equal(encoding, "utf8");
          return "/* Synthetic browser script. */";
        },
      };
      assert.equal(name, "node:http");
      return { createServer(callback: RequestListener) { listener = callback; return {}; } };
    },
  });
  const { createWorkflowServer } = moduleObject.exports as {
    createWorkflowServer: typeof import("../web/server.js").createWorkflowServer;
  };
  createWorkflowServer(manager, configuredOrigin, isShuttingDown, remoteOrigin, handoffStore ? {
    ...handoffStore,
    loadSnapshot: handoffStore.loadSnapshot ?? (async () => {
      const note = await handoffStore.load(); return { note, revision: getHandoffRevision(note) };
    }),
    saveIfCurrent: handoffStore.saveIfCurrent ?? (async input => {
      const note = await handoffStore.save((input as CodingSessionHandoffSaveRequest).content);
      return { status: "saved", snapshot: { note, revision: getHandoffRevision(note) } };
    }),
  } : undefined, celtics);

  async function request(method: string, url: string, headers: IncomingHttpHeaders = { host },
    body?: { chunks?: Buffer[]; beforeEnd?: () => void; failure?: "error" | "aborted" }) {
    const response = {
      statusCode: 0,
      headers: {} as Record<string, string>,
      body: "",
      ends: 0,
      setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
      end(body: string) { this.ends++; this.body = body; },
    };
    const incoming = Object.assign(new EventEmitter(), { method, url: url, headers });
    const pending = listener(incoming as unknown as Parameters<RequestListener>[0],
      response as unknown as Parameters<RequestListener>[1]);
    for (const chunk of body?.chunks ?? []) incoming.emit("data", chunk);
    body?.beforeEnd?.();
    if (body?.failure === "error") incoming.emit("error", new Error("Synthetic private read failure"));
    else if (body?.failure) incoming.emit(body.failure);
    else incoming.emit("end");
    await pending;
    assert.equal(response.ends, 1, "Every request must send exactly one response");
    const isHtml = response.headers["content-type"] === "text/html; charset=utf-8";
    const isScript = response.headers["content-type"] === "text/javascript; charset=utf-8";
    if (!isHtml && !isScript) assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["access-control-allow-origin"], undefined);
    return { status: response.statusCode, body: isHtml || isScript ? response.body : JSON.parse(response.body),
      ...(response.headers.connection ? { connection: response.headers.connection } : {}) };
  }
  const post = (url: string) => request("POST", url, {
    host, origin, "x-jarvis-request": "workflow",
  });
  return { request, post, manager, calls: () => calls, signal: () => signal,
    finish: (result: WorkflowResult) => finish(result) };
}

test("Celtics saved-draft reads return stored content without executing either workflow", async () => {
  const draft = buildCelticsFinalScoreDraft({
    provider: "espn", gameId: "123", status: "final", startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
    homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
    awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-14T12:00:00.000Z",
  }, "2026-12-14T12:01:00.000Z")!;
  let executions = 0;
  let reads = 0;
  const execute = async (): Promise<CelticsDraftWorkflowOutcome> => { executions++; throw new Error("Unexpected execution"); };
  const manager = createCelticsDraftRunManager(execute);
  const service = {
    run: execute,
    list: async () => { reads++; return [draft]; },
    getById: async (id: string) => { reads++; return id === draft.id ? draft : undefined; },
  };
  const h = harness(origin, () => false, undefined, undefined, { manager, service });
  const listed = await h.request("GET", "/api/celtics/drafts");
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body, { drafts: [draft] });
  const found = await h.request("GET", `/api/celtics/drafts/${draft.id}`);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, { draft });
  const missing = await h.request("GET", "/api/celtics/drafts/espn-456");
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { error: "The requested Celtics draft is unavailable." });
  assert.equal(reads, 3);
  assert.equal(executions, 0);
  assert.equal(h.calls(), 0);
});

test("Celtics saved-draft reads handle empty storage and reject malformed IDs before lookup", async () => {
  let lookups = 0;
  const manager = createCelticsDraftRunManager(async () => { throw new Error("Unexpected execution"); });
  const service = {
    run: async () => { throw new Error("Unexpected execution"); },
    list: async () => [],
    getById: async () => { lookups++; return undefined; },
  };
  const h = harness(origin, () => false, undefined, undefined, { manager, service });
  const empty = await h.request("GET", "/api/celtics/drafts");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body, { drafts: [] });
  for (const id of ["123", "espn-", "espn-12x", "other-123", "espn-%31", "12345678-1234-4234-8234-123456789abc"]) {
    const response = await h.request("GET", `/api/celtics/drafts/${id}`);
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, { error: "The Celtics draft ID is invalid." });
  }
  assert.equal(lookups, 0);
});

test("Celtics saved-draft reads hide storage errors and retain availability and host protections", async () => {
  let reads = 0;
  const manager = createCelticsDraftRunManager(async () => { throw new Error("Unexpected execution"); });
  const failRead = async (): Promise<never> => { reads++; throw new Error("Synthetic private storage details"); };
  const service = { run: async () => { throw new Error("Unexpected execution"); }, list: failRead, getById: failRead };
  let closing = false;
  const h = harness(origin, () => closing, "https://jarvis.example.ts.net", undefined, { manager, service });
  for (const [path, message] of [
    ["/api/celtics/drafts", "The saved Celtics drafts could not be loaded."],
    ["/api/celtics/drafts/espn-123", "The saved Celtics draft could not be loaded."],
  ] as const) {
    const failed = await h.request("GET", path);
    assert.equal(failed.status, 500);
    assert.deepEqual(failed.body, { error: message });
    assert.equal((await harness().request("GET", path)).status, 503);
    assert.equal((await h.request("GET", path, { host: "untrusted.example" })).status, 403);
  }
  assert.equal(reads, 2);
  closing = true;
  for (const path of ["/api/celtics/drafts", "/api/celtics/drafts/espn-123"]) {
    assert.equal((await h.request("GET", path)).status, 503);
  }
  assert.equal(reads, 2);
  assert.equal(h.calls(), 0);
});

test("Celtics POST starts through the manager, handles busy state, and replays a retained ID", async () => {
  let executions = 0;
  let finish!: (outcome: CelticsDraftWorkflowOutcome) => void;
  const manager = createCelticsDraftRunManager(async () => {
    executions++; return new Promise(resolve => { finish = resolve; });
  });
  const service = { run: async () => { throw new Error("Direct service execution is forbidden"); }, list: async () => [], getById: async () => undefined };
  const h = harness(origin, () => false, undefined, undefined, { manager, service });
  const id = "12345678-1234-4234-8234-123456789abc";
  const headers = { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id };
  const started = await h.request("POST", "/api/celtics/run", headers);
  assert.equal(started.status, 202);
  assert.deepEqual(started.body.run, { id, status: "running" });
  assert.equal((await h.request("POST", "/api/celtics/run", headers)).body.run.id, id);
  assert.equal(executions, 1);
  assert.equal((await h.request("POST", "/api/celtics/run", { ...headers, "x-jarvis-run-id": "12345678-1234-4234-8234-123456789abd" })).status, 409);
  finish({ status: "not_found" });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  const replayed = await h.request("POST", "/api/celtics/run", headers);
  assert.equal(replayed.status, 202);
  assert.equal(replayed.body.run.status, "completed");
  assert.equal(executions, 1);
  assert.equal(h.calls(), 0);
});

test("Celtics POST validates request IDs before starting any execution", async () => {
  let executions = 0;
  const manager = createCelticsDraftRunManager(async () => { executions++; return { status: "not_found" }; });
  const service = { run: async () => { throw new Error("Unexpected execution"); }, list: async () => [], getById: async () => undefined };
  const h = harness(origin, () => false, undefined, undefined, { manager, service });
  for (const id of [undefined, "", "invalid", ["12345678-1234-4234-8234-123456789abc"]]) {
    const response = await h.request("POST", "/api/celtics/run", { host, origin, "x-jarvis-request": "workflow", ...(id === undefined ? {} : { "x-jarvis-run-id": id }) });
    assert.equal(response.status, 400);
    assert.equal(response.body.error, "The Celtics run ID is invalid.");
  }
  assert.equal(executions, 0);
});

test("Celtics cancellation targets its run and waits for execution to settle", async () => {
  let finish!: (outcome: CelticsDraftWorkflowOutcome) => void;
  let signal: AbortSignal | undefined;
  const manager = createCelticsDraftRunManager(async value => { signal = value; return new Promise(resolve => { finish = resolve; }); });
  const service = { run: async () => { throw new Error("Unexpected execution"); }, list: async () => [], getById: async () => undefined };
  const h = harness(origin, () => false, undefined, undefined, { manager, service });
  const id = "12345678-1234-4234-8234-123456789abc";
  const other = "12345678-1234-4234-8234-123456789abd";
  const headers = { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id };
  await h.request("POST", "/api/celtics/run", headers);
  assert.equal((await h.request("POST", `/api/celtics/run/${other}/cancel`, headers)).status, 409);
  assert.equal(signal?.aborted, false);
  assert.equal((await h.request("POST", "/api/celtics/run/invalid/cancel", headers)).status, 400);
  const cancelled = await h.request("POST", `/api/celtics/run/${id}/cancel`, headers);
  assert.equal(cancelled.status, 202);
  assert.equal(cancelled.body.run.id, id);
  assert.equal(cancelled.body.run.status, "running");
  assert.equal(signal?.aborted, true);
  assert.equal((await h.request("POST", "/api/celtics/run", { ...headers, "x-jarvis-run-id": other })).status, 409);
  finish({ status: "not_found" });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal((await h.request("GET", `/api/celtics/run/${id}`)).body.run.status, "cancelled");
  assert.equal((await h.request("POST", `/api/celtics/run/${id}/cancel`, headers)).status, 409);
  assert.equal(h.calls(), 0);
});

test("Celtics POST routes retain host, origin, marker, shutdown, and availability checks", async () => {
  let executions = 0;
  const manager = createCelticsDraftRunManager(async () => { executions++; return { status: "not_found" }; });
  const service = { run: async () => { throw new Error("Unexpected execution"); }, list: async () => [], getById: async () => undefined };
  let closing = false;
  const remoteOrigin = "https://jarvis.example.ts.net";
  const h = harness(origin, () => closing, remoteOrigin, undefined, { manager, service });
  const id = "12345678-1234-4234-8234-123456789abc";
  const headers = { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id };
  for (const path of ["/api/celtics/run", `/api/celtics/run/${id}/cancel`]) {
    for (const denied of [{ ...headers, host: "untrusted.example" }, { ...headers, origin: "https://untrusted.example" }, { host, origin }]) {
      assert.equal((await h.request("POST", path, denied)).status, 403);
    }
    assert.equal((await harness().request("POST", path, headers)).status, 503);
    closing = true;
    assert.equal((await h.request("POST", path, headers)).status, 503);
    closing = false;
  }
  assert.equal(executions, 0);
  const remote = await h.request("POST", "/api/celtics/run", {
    ...headers, host: "jarvis.example.ts.net", origin: remoteOrigin,
  });
  assert.equal(remote.status, 202);
  assert.equal(executions, 1);
});

test("Celtics GET routes read current and retained runs without executing service work", async () => {
  let executions = 0;
  let serviceCalls = 0;
  const manager = createCelticsDraftRunManager(async () => { executions++; return { status: "not_found" }; });
  const service = {
    run: async () => { serviceCalls++; throw new Error("Unexpected service execution"); },
    list: async () => { throw new Error("Unexpected storage read"); },
    getById: async () => { throw new Error("Unexpected storage read"); },
  };
  const h = harness(origin, () => false, undefined, undefined, { manager, service });
  assert.deepEqual((await h.request("GET", "/api/celtics/run")).body, { run: null });
  const first = "12345678-1234-4234-8234-123456789abc";
  const second = "12345678-1234-4234-8234-123456789abd";
  manager.startRun(first);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  manager.startRun(second);
  const current = await h.request("GET", "/api/celtics/run");
  assert.equal(current.status, 200);
  assert.equal(current.body.run.id, second);
  const retained = await h.request("GET", `/api/celtics/run/${first}`);
  assert.equal(retained.status, 200);
  assert.equal(retained.body.run.id, first);
  assert.equal(retained.body.run.status, "completed");
  assert.equal(executions, 2);
  assert.equal(serviceCalls, 0);
  assert.equal(h.calls(), 0);
});

test("Celtics run reads distinguish unavailable service, invalid IDs, and unknown runs", async () => {
  const id = "12345678-1234-4234-8234-123456789abc";
  for (const path of ["/api/celtics/run", `/api/celtics/run/${id}`]) {
    const response = await harness().request("GET", path);
    assert.equal(response.status, 503);
    assert.equal(response.body.error, "The Celtics draft service is unavailable.");
  }
  const manager = createCelticsDraftRunManager(async () => { throw new Error("Unexpected execution"); });
  const service = { run: async () => { throw new Error("Unexpected execution"); }, list: async () => [], getById: async () => undefined };
  let closing = false;
  const h = harness(origin, () => closing, undefined, undefined, { manager, service });
  const invalid = await h.request("GET", "/api/celtics/run/not-a-uuid");
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, "The Celtics run ID is invalid.");
  const missing = await h.request("GET", `/api/celtics/run/${id}`);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, "The requested Celtics draft run is unavailable.");
  assert.equal((await h.request("GET", "/api/celtics/run", { host: "untrusted.example" })).status, 403);
  closing = true;
  assert.equal((await h.request("GET", `/api/celtics/run/${id}`)).status, 503);
});

test("handoff POST validates content, waits for save completion, and never starts a workflow", async () => {
  let resolve!: () => void;
  let saved = "";
  const note = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  const h = harness(origin, () => false, undefined, {
    load: async () => null,
    save: async content => { saved = String(content); await new Promise<void>(accept => { resolve = accept; }); return note; },
  });
  let finished = false;
  const pending = h.request("POST", "/api/handoff", { host, origin, "x-jarvis-request": "workflow" },
    { chunks: [Buffer.from(JSON.stringify({ content: "  Next: Notes.  ", expectedRevision: null }))] }).then(value => { finished = true; return value; });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(saved, "Next: Notes.");
  assert.equal(finished, false);
  resolve();
  const response = await pending;
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { note, revision: getHandoffRevision(note) });
  assert.equal(h.calls(), 0);
});

test("handoff conflicts return HTTP 409 with the latest snapshot and forward the expected revision", async () => {
  const note = { content: "Newer note", updatedAt: "2026-12-13T15:30:00.000Z" };
  const snapshot = { note, revision: getHandoffRevision(note) };
  const stale = "a".repeat(64);
  let calls = 0;
  const h = harness(origin, () => false, undefined, {
    load: async () => note,
    save: async () => { throw new Error("Unguarded save must not be called"); },
    saveIfCurrent: async input => {
      calls++;
      assert.deepEqual(input, { content: "My draft", expectedRevision: stale });
      return { status: "conflict", snapshot };
    },
  });
  const response = await h.request("POST", "/api/handoff", { host, origin, "x-jarvis-request": "workflow" },
    { chunks: [Buffer.from(JSON.stringify({ content: "My draft", expectedRevision: stale }))] });
  assert.equal(response.status, 409);
  assert.deepEqual(response.body, snapshot);
  assert.equal(calls, 1);
  assert.equal(h.calls(), 0);
});

test("invalid, oversized, aborted, and failed handoff bodies never save", async () => {
  let saves = 0;
  const h = harness(origin, () => false, undefined, {
    load: async () => null,
    save: async () => { saves++; throw new Error("Unexpected save"); },
  });
  const headers = { host, origin, "x-jarvis-request": "workflow" };
  for (const body of ["", "{", "{}", '{"content":" "}', "x".repeat(16385),
    JSON.stringify({ content: "x".repeat(2001), expectedRevision: null }),
    JSON.stringify({ content: "Note" }), JSON.stringify({ content: "Note", expectedRevision: "bad" }),
    JSON.stringify({ content: "Note", updatedAt: "spoofed" })]) {
    assert.equal((await h.request("POST", "/api/handoff", headers, { chunks: [Buffer.from(body)] })).status, 400);
  }
  for (const failure of ["error", "aborted"] as const) {
    assert.equal((await h.request("POST", "/api/handoff", headers, { failure })).status, 400);
  }
  assert.equal(saves, 0);
});

test("handoff save failures and unavailable storage use distinct fixed responses", async () => {
  const headers = { host, origin, "x-jarvis-request": "workflow" };
  assert.equal((await harness().request("POST", "/api/handoff", headers)).status, 503);
  const h = harness(origin, () => false, undefined, {
    load: async () => null,
    save: async () => { throw new Error("Synthetic private write failure"); },
  });
  const response = await h.request("POST", "/api/handoff", headers, { chunks: [Buffer.from('{"content":"Next: Notes.","expectedRevision":null}')] });
  assert.equal(response.status, 500);
  assert.equal(response.body.error, "The coding-session handoff could not be saved.");
});

test("handoff saves retain request protections and recheck shutdown after body collection", async () => {
  let saves = 0;
  let shuttingDown = false;
  const h = harness(origin, () => shuttingDown, undefined, {
    load: async () => null,
    save: async () => { saves++; throw new Error("Unexpected save"); },
  });
  for (const headers of [{ host }, { host, origin },
    { host, origin: "https://untrusted.example", "x-jarvis-request": "workflow" }]) {
    assert.equal((await h.request("POST", "/api/handoff", headers)).status, 403);
  }
  const response = await h.request("POST", "/api/handoff", { host, origin, "x-jarvis-request": "workflow" }, {
    chunks: [Buffer.from('{"content":"Next: Notes.","expectedRevision":null}')], beforeEnd: () => { shuttingDown = true; },
  });
  assert.equal(response.status, 503);
  assert.equal(saves, 0);
});

test("handoff GET returns a saved note or null without starting work", async () => {
  for (const note of [null, { content: "Next: Save notes.", updatedAt: "2026-12-13T15:30:00.000Z" }]) {
    let reads = 0;
    const h = harness(origin, () => false, undefined, {
      load: async () => { reads++; return note; },
      save: async () => { throw new Error("Unexpected save"); },
    });
    const response = await h.request("GET", "/api/handoff");
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { note, revision: getHandoffRevision(note) });
    assert.equal(reads, 1);
    assert.equal(h.calls(), 0);
  }
});

test("handoff GET reports unavailable storage and hides load error details", async () => {
  const unavailable = await harness().request("GET", "/api/handoff");
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error, "Coding-session handoff storage is unavailable.");
  const h = harness(origin, () => false, undefined, {
    load: async () => { throw new Error("Synthetic private file error"); },
    save: async () => { throw new Error("Unexpected save"); },
  });
  const failure = await h.request("GET", "/api/handoff");
  assert.equal(failure.status, 500);
  assert.equal(failure.body.error, "The saved coding-session handoff could not be loaded.");
  assert.equal(h.calls(), 0);
});

test("handoff GET retains host and shutdown protection", async () => {
  let reads = 0;
  let shuttingDown = false;
  const h = harness(origin, () => shuttingDown, undefined, {
    load: async () => { reads++; return null; },
    save: async () => { throw new Error("Unexpected save"); },
  });
  assert.equal((await h.request("GET", "/api/handoff", { host: "untrusted.example" })).status, 403);
  shuttingDown = true;
  assert.equal((await h.request("GET", "/api/handoff")).status, 503);
  assert.equal(reads, 0);
});

test("remote origin configuration requires a canonical HTTPS Tailscale address", async () => {
  for (const value of ["http://jarvis.example.ts.net", "https://example.com",
    "https://jarvis.example.ts.net.attacker.example", "https://jarvis.example.ts.net:8443",
    "https://jarvis.example.ts.net/", "https://jarvis.example.ts.net/path",
    "https://jarvis.example.ts.net?query=1", "https://jarvis.example.ts.net#fragment",
    "https://synthetic:synthetic@jarvis.example.ts.net", ""]) {
    assert.throws(() => harness(origin, () => false, value));
  }
  assert.doesNotThrow(() => harness(origin, () => false, "https://jarvis.example.ts.net"));
});

test("remote requests require the exact configured host and its matching origin", async () => {
  const remoteOrigin = "https://jarvis.example.ts.net";
  const remoteHost = "jarvis.example.ts.net";
  const h = harness(origin, () => false, remoteOrigin);
  assert.equal((await h.request("GET", "/", { host: remoteHost })).status, 200);
  assert.equal((await h.request("GET", "/api/run", { host })).status, 200);
  for (const headers of [
    { host: remoteHost, origin },
    { host, origin: remoteOrigin },
    { host: "other.example.ts.net", origin: remoteOrigin },
    { host: remoteHost },
    { host: remoteHost, origin: "null" },
  ]) assert.equal((await h.request("POST", "/api/run", {
    ...headers, "x-jarvis-request": "workflow",
  })).status, 403);
  assert.equal((await h.request("POST", "/api/run", { host: remoteHost, origin: remoteOrigin })).status, 403);
  assert.equal(h.calls(), 0);
  assert.equal((await h.request("POST", "/api/run", {
    host: remoteHost, origin: remoteOrigin, "x-jarvis-request": "workflow",
  })).status, 202);
  assert.equal(h.calls(), 1);
});

test("remote mode stays disabled by default and forwarded headers cannot authorize requests", async () => {
  const h = harness();
  assert.equal((await h.request("GET", "/", { host: "jarvis.example.ts.net" })).status, 403);
  assert.equal((await h.request("POST", "/api/run", {
    host: "untrusted.example", origin, "x-jarvis-request": "workflow",
    "x-forwarded-host": host, "x-forwarded-proto": "http",
  })).status, 403);
  assert.equal(h.calls(), 0);
});

test("run-specific GET retains the requested result after a newer run starts", async () => {
  const h = harness();
  const first = (await h.post("/api/run")).body.run;
  assert.equal((await h.request("GET", `/api/run/${first.id}`)).body.run.status, "running");
  h.finish({ status: "completed", steps: [], briefing: "First synthetic result" });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const second = (await h.post("/api/run")).body.run;
  const saved = (await h.request("GET", `/api/run/${first.id}`));
  assert.equal(saved.status, 200);
  assert.equal(saved.body.run.id, first.id);
  assert.equal(saved.body.run.status, "completed");
  assert.equal(saved.body.run.result.briefing, "First synthetic result");
  assert.equal((await h.request("GET", "/api/run")).body.run.id, second.id);
  assert.equal(h.calls(), 2);
  h.finish({ status: "completed", steps: [] });
  for (let i = 0; i < 10; i++) await Promise.resolve();
});

test("admission headers are validated and replay returns the same run without executing twice", async () => {
  const h = harness();
  const state = h.manager.getAdmissionState();
  const id = "12345678-1234-4234-8234-123456789abc";
  const headers = { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id,
    "x-jarvis-service-id": state.serviceId, "x-jarvis-sequence": String(state.sequence) };
  for (const invalid of [
    { ...headers, "x-jarvis-run-id": "invalid" },
    { ...headers, "x-jarvis-sequence": "-1" },
    { ...headers, "x-jarvis-sequence": "1.5" },
    { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id },
  ]) assert.equal((await h.request("POST", "/api/run", invalid)).status, 400);
  const first = (await h.request("POST", "/api/run", headers));
  assert.equal(first.status, 202);
  assert.equal(first.body.run.id, id);
  assert.equal((await h.request("POST", "/api/run", headers)).body.run.id, id);
  assert.equal(h.calls(), 1);
  h.finish({ status: "completed", steps: [], briefing: "Owned outcome" });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal((await h.request("POST", "/api/run", headers)).body.run.status, "completed");
  assert.equal(h.calls(), 1);
});

test("cancelling a pending admission prevents a delayed start from executing", async () => {
  const h = harness();
  const state = h.manager.getAdmissionState();
  const id = "12345678-1234-4234-8234-123456789abc";
  const headers = { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id,
    "x-jarvis-service-id": state.serviceId, "x-jarvis-sequence": String(state.sequence) };
  assert.equal((await h.request("POST", `/api/run/${id}/cancel`, headers)).status, 202);
  assert.equal((await h.request("POST", "/api/run", headers)).body.run.status, "cancelled");
  assert.equal(h.calls(), 0);
  const wrongPath = "/api/run/00000000-0000-0000-0000-000000000000/cancel";
  assert.equal((await h.request("POST", wrongPath, headers)).status, 400);
});

test("restarted services reject stale admission, lookup, and cancellation without executing work", async () => {
  const old = harness();
  const current = harness();
  const state = old.manager.getAdmissionState();
  const id = "12345678-1234-4234-8234-123456789abc";
  const headers = { host, origin, "x-jarvis-request": "workflow", "x-jarvis-run-id": id,
    "x-jarvis-service-id": state.serviceId, "x-jarvis-sequence": String(state.sequence) };
  assert.equal((await current.request("POST", "/api/run", headers)).status, 412);
  assert.equal((await current.request("GET", `/api/run/${id}`, headers)).status, 412);
  assert.equal((await current.request("POST", `/api/run/${id}/cancel`, headers)).status, 412);
  assert.equal(current.calls(), 0);
});

test("run-specific GET rejects unknown IDs and remains behind host and shutdown checks", async () => {
  let closing = false;
  const remoteOrigin = "https://jarvis.example.ts.net";
  const h = harness(origin, () => closing, remoteOrigin);
  const path = "/api/run/00000000-0000-0000-0000-000000000000";
  for (const allowedHost of [host, "jarvis.example.ts.net"]) {
    const missing = (await h.request("GET", path, { host: allowedHost }));
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error, "The requested workflow run is unavailable.");
  }
  assert.equal((await h.request("GET", path, { host: "untrusted.example" })).status, 403);
  assert.equal((await h.request("GET", "/api/run/not-an-id")).status, 404);
  closing = true;
  assert.equal((await h.request("GET", path)).status, 503);
  assert.equal(h.calls(), 0);
});

test("remote configuration preserves local actions and rejects forwarded-host substitution", async () => {
  const remoteOrigin = "https://jarvis.example.ts.net";
  const h = harness(origin, () => false, remoteOrigin);
  assert.equal((await h.request("POST", "/api/run", {
    host, origin: remoteOrigin, "x-forwarded-host": "jarvis.example.ts.net",
    "x-forwarded-proto": "https", "x-jarvis-request": "workflow",
  })).status, 403);
  assert.equal(h.calls(), 0);
  assert.equal((await h.post("/api/run")).status, 202);
  assert.equal(h.calls(), 1);
});

test("remote cancellation and shutdown retain the same ownership and request protections", async () => {
  let closing = false;
  const remoteOrigin = "https://jarvis.example.ts.net";
  const headers = { host: "jarvis.example.ts.net", origin: remoteOrigin,
    "x-jarvis-request": "workflow" };
  const h = harness(origin, () => closing, remoteOrigin);
  const started = (await h.request("POST", "/api/run", headers));
  const cancelPath = `/api/run/${started.body.run.id}/cancel`;
  assert.equal((await h.request("POST", "/api/run", headers)).status, 409);
  assert.equal((await h.request("POST", cancelPath, { ...headers, origin })).status, 403);
  assert.equal(h.signal()?.aborted, false);
  assert.equal((await h.request("POST", cancelPath, headers)).status, 202);
  assert.equal(h.signal()?.aborted, true);
  h.finish({ status: "completed", steps: [], briefing: "Must not appear" });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const final = (await h.request("GET", "/api/run", headers)).body.run;
  assert.equal(final.status, "cancelled");
  assert.equal(final.result.briefing, undefined);
  closing = true;
  assert.equal((await h.request("POST", "/api/run", headers)).status, 503);
  assert.equal(h.calls(), 1);
});

test("shutdown rejects requests on existing connections without starting another workflow", async () => {
  let closing = false;
  const h = harness(origin, () => closing);
  const started = (await h.post("/api/run"));
  assert.equal(started.status, 202);
  h.finish({ status: "completed", steps: [] });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  closing = true;
  for (const reply of [(await h.post("/api/run")), (await h.request("GET", "/api/run")),
    (await h.post(`/api/run/${started.body.run.id}/cancel`)), (await h.request("GET", "/"))]) {
    assert.equal(reply.status, 503);
    assert.equal(reply.connection, "close");
    assert.equal(reply.body.error, "The workflow server is shutting down.");
  }
  assert.equal(h.calls(), 1);
});

test("server configuration requires a canonical HTTP loopback origin with a fixed port", async () => {
  for (const value of [
    "https://127.0.0.1:3210", "http://localhost:3210", "http://0.0.0.0:3210",
    "http://192.168.1.10:3210",
  ]) assert.throws(() => harness(value), /requires an HTTP origin on 127\.0\.0\.1/);
  for (const value of [
    `${origin}/`, `${origin}/api/run`, `${origin}?start=true`, `${origin}#fragment`,
    "http://synthetic:synthetic@127.0.0.1:3210",
  ]) assert.throws(() => harness(value), /only the scheme, host, and port/);
  for (const value of ["http://127.0.0.1", "http://127.0.0.1:0"]) {
    assert.throws(() => harness(value), /requires an explicit port/);
  }
  assert.throws(() => harness("http://127.0.0.1:65536"));
  assert.throws(() => harness("not a URL"));
  assert.doesNotThrow(() => harness(origin));
  assert.doesNotThrow(() => harness("http://127.0.0.1:65535"));
});

test("API rejects unexpected hosts and untrusted POST requests before execution", async () => {
  const h = harness();
  for (const headers of [{}, { host: "example.com" }, { host: "localhost:3210" }]) {
    assert.equal((await h.request("GET", "/api/run", headers)).status, 403);
    assert.equal((await h.request("POST", "/api/run", headers)).status, 403);
  }
  for (const headers of [
    { host },
    { host, origin: "http://example.com", "x-jarvis-request": "workflow" },
    { host, origin },
    { host, origin, "x-jarvis-request": "wrong" },
  ]) {
    assert.equal((await h.request("POST", "/api/run", headers)).status, 403);
    assert.equal((await h.request("POST", "/api/run/00000000-0000-0000-0000-000000000000/cancel", headers)).status, 403);
  }
  assert.equal(h.calls(), 0);
  assert.equal(h.manager.getCurrentRun(), undefined);
});

test("API starts one run, reports busy, and exposes its completed result", async () => {
  const h = harness();
  const initial = (await h.request("GET", "/api/run"));
  assert.equal(initial.status, 200);
  assert.equal(initial.body.run, null);
  assert.deepEqual(initial.body.admission, h.manager.getAdmissionState());
  assert.equal(h.calls(), 0);
  const started = (await h.post("/api/run"));
  assert.equal(started.status, 202);
  assert.equal(started.body.run.status, "running");
  assert.equal((await h.post("/api/run")).status, 409);
  assert.equal(h.calls(), 1);
  assert.deepEqual((await h.request("GET", "/api/run")).body.run, started.body.run);
  h.finish({ status: "completed", steps: [], briefing: "Synthetic checkpoint briefing." });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const completed = (await h.request("GET", "/api/run")).body.run;
  assert.equal(completed.id, started.body.run.id);
  assert.equal(completed.status, "completed");
  assert.equal(completed.result.briefing, "Synthetic checkpoint briefing.");
});

test("API cancellation targets the active ID and acknowledges pending cancellation", async () => {
  const h = harness();
  const absent = "/api/run/00000000-0000-0000-0000-000000000000/cancel";
  assert.equal((await h.post(absent)).status, 409);
  const id = (await h.post("/api/run")).body.run.id;
  assert.equal((await h.post(absent)).status, 409);
  assert.equal(h.signal()?.aborted, false);
  const cancelled = (await h.post(`/api/run/${id}/cancel`));
  assert.equal(cancelled.status, 202);
  assert.equal(cancelled.body.message, "Cancellation requested. Waiting for the workflow to stop.");
  assert.equal(cancelled.body.run.status, "running");
  assert.equal(h.signal()?.aborted, true);
  assert.equal((await h.post("/api/run")).status, 409);
  h.finish({ status: "completed", steps: [], briefing: "Late briefing must be suppressed." });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const final = (await h.request("GET", "/api/run")).body.run;
  assert.equal(final.status, "cancelled");
  assert.equal(final.result.briefing, undefined);
  assert.equal((await h.post(`/api/run/${id}/cancel`)).status, 409);
});

test("page route serves HTML without starting a workflow", async () => {
  const h = harness();
  const page = (await h.request("GET", "/"));
  assert.equal(page.status, 200);
  assert.equal(page.body, renderWorkflowPage());
  assert.match(page.body, /id="start-workflow" type="button" disabled/);
  assert.match(page.body, /id="cancel-workflow" type="button" disabled/);
  assert.equal((await h.request("GET", "/", { host: "example.com" })).status, 403);
  assert.equal(h.calls(), 0);
});

test("script route serves the fixed browser script and enforces the host check", async () => {
  const h = harness();
  assert.deepEqual((await h.request("GET", "/client.js")), {
    status: 200, body: "/* Synthetic browser script. */",
  });
  assert.equal((await h.request("GET", "/client.js", { host: "example.com" })).status, 403);
  assert.equal((await h.request("GET", "/../client.js")).status, 404);
  assert.equal((await h.post("/client.js")).status, 404);
  assert.equal(h.calls(), 0);
});

test("unknown routes and unsupported methods never start a workflow", async () => {
  const h = harness();
  for (const [method, url] of [
    ["GET", "/unknown"], ["GET", "/api/run?start=true"], ["OPTIONS", "/api/run"],
    ["DELETE", "/api/run"], ["GET", "/api/run/00000000-0000-0000-0000-000000000000/cancel"],
  ] as const) assert.equal((await h.request(method, url)).status, 404);
  assert.equal((await h.post("/api/run/not-an-id/cancel")).status, 404);
  assert.equal((await h.post("/unknown")).status, 404);
  assert.equal(h.calls(), 0);
});
