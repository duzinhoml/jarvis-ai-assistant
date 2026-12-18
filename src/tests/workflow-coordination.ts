import { createCelticsPhotoSuggestion } from "../celtics/photoSuggestion.js";
import { parseHandoffSaveBody } from "../workflows/handoffValidation.js";
import { EventEmitter } from "node:events";
import { parseCodingSessionBody } from "../workflows/sessionRequest.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { RequestListener, IncomingHttpHeaders } from "node:http";
import { transformSync } from "esbuild";
import { randomUUID } from "node:crypto";
import { createWorkflowRunManager } from "../web/runManager.js";
import { parseWorkflowRun } from "../workflows/runSnapshot.js";
import type { WorkflowResult } from "../workflows/types.js";

const origin = "http://127.0.0.1:3210";
const host = "127.0.0.1:3210";
const result = (briefing = "Synthetic shared briefing."): WorkflowResult => ({
  status: "completed", briefing,
  steps: [{ step: "prepare_briefing", status: "completed", message: "Prepared." }],
});
async function flush() { for (let i = 0; i < 30; i++) await Promise.resolve(); }

function harness(beforeVoicePost?: () => void | Promise<void>, scenario: {
  loseAcknowledgment?: boolean;
  delayStart?: boolean;
  abortOnStart?: AbortController;
  completeOnStart?: boolean;
} = {}) {
  let calls = 0;
  let executionSignal: AbortSignal | undefined;
  let finish!: (value: WorkflowResult) => void;
  const manager = createWorkflowRunManager(signal => {
    calls++; executionSignal = signal;
    return new Promise(resolve => { finish = resolve; });
  });
  let listener!: RequestListener;
  const serverModule = { exports: {} };
  const serverSource = transformSync(readFileSync(new URL("../web/server.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
    define: { "import.meta.url": JSON.stringify(new URL("../web/server.ts", import.meta.url).href) },
  }).code;
  runInNewContext(serverSource, {
    module: serverModule, exports: serverModule.exports, URL, Buffer,
    require(name: string) {
      if (name === "../celtics/photoSuggestion.js") return { createCelticsPhotoSuggestion };
      if (name === "node:fs/promises" || name === "node:os" || name === "node:path") return {};
      if (name === "../workflows/sessionRequest.js") return { parseCodingSessionBody };
      if (name === "../workflows/handoffValidation.js") return { parseHandoffSaveBody };
      if (name === "./page.js") return { renderWorkflowPage: () => "Synthetic page" };
      if (name === "node:fs") return { readFileSync: () => "/* Synthetic script */" };
      assert.equal(name, "node:http");
      return { createServer(callback: RequestListener) { listener = callback; return {}; } };
    },
  });
  (serverModule.exports as typeof import("../web/server.js")).createWorkflowServer(manager, origin);

  async function request(method: string, path: string, headers: IncomingHttpHeaders = { host }) {
    const response = { statusCode: 0, body: "", ends: 0,
      setHeader() {}, end(body: string) { this.body = body; this.ends++; } };
    const incoming = Object.assign(new EventEmitter(), { method, url: path, headers });
    const pending = listener(incoming as unknown as Parameters<RequestListener>[0],
      response as unknown as Parameters<RequestListener>[1]);
    incoming.emit("end");
    await pending;
    assert.equal(response.ends, 1);
    return { status: response.statusCode, body: JSON.parse(response.body) };
  }
  const browserPost = (path = "/api/run") => request("POST", path,
    { host, origin, "x-jarvis-request": "workflow" });
  const voiceCalls: { method: string; path: string }[] = [];
  const delayedStarts: (() => Promise<number>)[] = [];
  const pauses: (() => void)[] = [];
  const clientModule = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../workflows/client.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module: clientModule, exports: clientModule.exports,
    require(name: string) {
      if (name === "./runSnapshot.js") return { parseWorkflowRun };
      if (name === "node:crypto") return { randomUUID };
      assert.equal(name, "node:timers/promises");
      return { setTimeout: (_milliseconds: number, _value: unknown, options: { signal: AbortSignal }) =>
        new Promise<void>((resolve, reject) => {
          const abort = () => reject(new DOMException("Synthetic interruption", "AbortError"));
          if (options.signal.aborted) { abort(); return; }
          options.signal.addEventListener("abort", abort, { once: true });
          pauses.push(() => { options.signal.removeEventListener("abort", abort); resolve(); });
        }) };
    },
    AbortSignal: {
      any: (signals: AbortSignal[]) => AbortSignal.any(signals),
      timeout: () => new AbortController().signal,
    },
    fetch: async (url: string, options: RequestInit) => {
      const parsed = new URL(url);
      assert.equal(parsed.origin, origin);
      const method = options.method ?? "GET";
      voiceCalls.push({ method, path: parsed.pathname });
      if (method === "POST" && parsed.pathname === "/api/run") await beforeVoicePost?.();
      const headers: IncomingHttpHeaders = { host };
      new Headers(options.headers).forEach((value, name) => { headers[name] = value; });
      const isStart = method === "POST" && parsed.pathname === "/api/run";
      if (isStart && scenario.delayStart) {
        delayedStarts.push(async () => (await request(method, parsed.pathname, headers)).status);
        scenario.abortOnStart?.abort();
        throw new Error("Synthetic delayed request and lost acknowledgment");
      }
      const response = await request(method, parsed.pathname, headers);
      if (isStart) {
        if (scenario.completeOnStart) { finish(result()); await flush(); }
        scenario.abortOnStart?.abort();
        if (scenario.loseAcknowledgment) throw new Error("Synthetic lost acknowledgment after acceptance");
      }
      return { ok: response.status >= 200 && response.status < 300, status: response.status,
        json: async () => response.body };
    },
  });
  const { requestCodingSession } = clientModule.exports as typeof import("../workflows/client.js");
  return { manager, request, browserPost, requestCodingSession, voiceCalls,
    calls: () => calls, signal: () => executionSignal,
    finish: (value = result()) => finish(value),
    deliverDelayedStart: () => delayedStarts.shift()?.(),
    resume: () => { for (const resolve of pauses.splice(0)) resolve(); } };
}

test("a browser-owned workflow makes voice busy without starting or cancelling extra work", async () => {
  const h = harness();
  const browser = (await h.browserPost());
  assert.equal(browser.status, 202);
  assert.equal((await h.requestCodingSession()).status, "busy");
  assert.equal(h.calls(), 1);
  assert.equal(h.signal()?.aborted, false);
  assert.equal(h.voiceCalls.filter(call => call.method === "POST").length, 0);
  h.finish(); await flush();
});

test("a voice-owned workflow is visible to the browser and rejects simultaneous browser work", async () => {
  const h = harness();
  const voice = h.requestCodingSession(); await flush();
  const visible = (await h.request("GET", "/api/run")).body.run;
  assert.equal(visible.status, "running");
  assert.equal((await h.browserPost()).status, 409);
  assert.equal(h.calls(), 1);
  h.finish(); await flush(); h.resume();
  const outcome = await voice;
  assert.equal(outcome.status, "finished");
  if (outcome.status === "finished") {
    assert.equal(outcome.run.id, visible.id);
    assert.equal(outcome.run.result?.briefing, "Synthetic shared briefing.");
  }
});

test("a browser claim between voice preflight and POST wins atomically", async () => {
  let browserStatus = 0;
  const h = harness(async () => { browserStatus = (await h.browserPost()).status; });
  assert.equal((await h.requestCodingSession()).status, "busy");
  assert.equal(browserStatus, 202);
  assert.equal(h.calls(), 1);
  assert.equal(h.signal()?.aborted, false);
  h.finish(); await flush();
});

test("voice interruption cancels its accepted run and retains the slot until execution settles", async () => {
  const h = harness();
  const controller = new AbortController();
  const voice = h.requestCodingSession(controller.signal); await flush();
  const id = h.manager.getCurrentRun()!.id;
  controller.abort();
  assert.equal((await voice).status, "cancelled");
  assert.equal(h.signal()?.aborted, true);
  assert.equal((await h.browserPost()).status, 409);
  assert.equal(h.voiceCalls.at(-1)!.path, `/api/run/${id}/cancel`);
  h.finish(); await flush();
  assert.equal(h.manager.getRun(id)?.status, "cancelled");
  assert.equal(h.manager.getRun(id)?.result?.briefing, undefined);
});

test("browser cancellation of a voice run is observed without replay or an extra voice cancel", async () => {
  const h = harness();
  const voice = h.requestCodingSession(); await flush();
  const id = h.manager.getCurrentRun()!.id;
  assert.equal((await h.browserPost(`/api/run/${id}/cancel`)).status, 202);
  assert.equal(h.signal()?.aborted, true);
  h.finish({ status: "cancelled", steps: [] }); await flush(); h.resume();
  const outcome = await voice;
  assert.equal(outcome.status, "finished");
  if (outcome.status === "finished") assert.equal(outcome.run.status, "cancelled");
  assert.equal(h.calls(), 1);
  assert.equal(h.voiceCalls.filter(call => call.path.endsWith("/cancel")).length, 0);
});

test("a newer browser run cannot replace the voice client's completed result or ownership", async () => {
  const h = harness();
  const voice = h.requestCodingSession(); await flush();
  const voiceId = h.manager.getCurrentRun()!.id;
  h.finish(result("Voice-owned result")); await flush();
  const browser = (await h.browserPost());
  assert.equal(browser.status, 202);
  assert.notEqual(browser.body.run.id, voiceId);
  h.resume();
  const outcome = await voice;
  assert.equal(outcome.status, "finished");
  if (outcome.status === "finished") {
    assert.equal(outcome.run.id, voiceId);
    assert.equal(outcome.run.result?.briefing, "Voice-owned result");
  }
  assert.equal(h.signal()?.aborted, false);
  assert.equal(h.manager.getCurrentRun()?.status, "running");
  h.finish(); await flush();
});

test("a lost acknowledgment recovers the actual accepted result without a second execution", async () => {
  const h = harness(undefined, { loseAcknowledgment: true, completeOnStart: true });
  const outcome = await h.requestCodingSession();
  assert.equal(outcome.status, "finished");
  if (outcome.status === "finished") {
    assert.equal(outcome.run.id, h.manager.getCurrentRun()?.id);
    assert.equal(outcome.run.result?.briefing, "Synthetic shared briefing.");
  }
  assert.equal(h.calls(), 1);
  assert.equal(h.voiceCalls.filter(call => call.method === "POST" && call.path === "/api/run").length, 1);
});

test("cancellation beats a delayed start and cannot accidentally cancel a newer browser run", async () => {
  const controller = new AbortController();
  const h = harness(undefined, { delayStart: true, abortOnStart: controller });
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.calls(), 0);
  const cancelledId = h.manager.getCurrentRun()!.id;
  assert.equal(h.manager.getRun(cancelledId)?.status, "cancelled");
  const browser = (await h.browserPost());
  assert.equal(browser.status, 202);
  assert.equal((await h.deliverDelayedStart()), 202);
  assert.equal(h.calls(), 1);
  assert.equal(h.manager.getCurrentRun()?.id, browser.body.run.id);
  assert.equal(h.signal()?.aborted, false);
  h.finish(); await flush();
});

test("a lost acknowledgment during interruption still cancels the accepted execution", async () => {
  const controller = new AbortController();
  const h = harness(undefined, { loseAcknowledgment: true, abortOnStart: controller });
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.calls(), 1);
  assert.equal(h.signal()?.aborted, true);
  assert.equal((await h.browserPost()).status, 409);
  h.finish(); await flush();
  assert.equal(h.manager.getCurrentRun()?.status, "cancelled");
});
