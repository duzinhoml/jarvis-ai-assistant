import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import type { CelticsDraftWorkflowOutcome, CelticsFinalScoreDraft } from "../celtics/types.js";

const draft = { id: "espn-123" } as CelticsFinalScoreDraft;
const now = Date.parse("2026-12-18T18:00:00.000Z");
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function harness(check: (signal: AbortSignal) => Promise<CelticsDraftWorkflowOutcome> = async () => ({ status: "not_found" }), intervalMs = 60_000) {
  const timers = new Map<object, { callback: () => void; delay: number; unreferenced: boolean }>();
  const signals: AbortSignal[] = [];
  const module = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../celtics/watcher.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module, exports: module.exports, structuredClone, AbortController,
    setTimeout(callback: () => void, delay: number) {
      const entry = { callback, delay, unreferenced: false };
      const handle = { unref: () => { entry.unreferenced = true; } };
      timers.set(handle, entry); return handle;
    },
    clearTimeout(handle: object) { timers.delete(handle); },
  });
  const { createCelticsWatcher } = module.exports as typeof import("../celtics/watcher.js");
  const watcher = createCelticsWatcher({ intervalMs, now: () => now, check: signal => { signals.push(signal); return check(signal); } });
  return { watcher, timers, signals, tick: () => {
    assert.equal(timers.size, 1);
    const [handle, timer] = timers.entries().next().value!;
    timers.delete(handle); timer.callback();
  } };
}

test("watcher is opt-in, snapshots are isolated, and start is idempotent", async () => {
  const h = harness();
  assert.equal(h.signals.length, 0);
  assert.equal(h.timers.size, 0);
  const snapshot = h.watcher.getStatus(); snapshot.enabled = true;
  assert.equal(h.watcher.getStatus().enabled, false);
  h.watcher.start(); h.watcher.start();
  assert.equal(h.signals.length, 1);
  assert.equal(h.watcher.getStatus().checking, true);
  await flush();
  assert.equal(h.watcher.getStatus().checking, false);
  assert.equal(h.watcher.getStatus().lastCheckedAt, new Date(now).toISOString());
  const timer = [...h.timers.values()][0]!;
  assert.equal(timer.delay, 60_000);
  assert.equal(timer.unreferenced, true);
  h.tick(); await flush();
  assert.equal(h.signals.length, 2);
  h.watcher.stop(); assert.equal(h.timers.size, 0);
});

test("watcher waits until a check settles before scheduling another", async () => {
  let finish!: (outcome: CelticsDraftWorkflowOutcome) => void;
  const h = harness(() => new Promise(resolve => { finish = resolve; }));
  h.watcher.start(); h.watcher.start();
  assert.equal(h.signals.length, 1); assert.equal(h.timers.size, 0);
  finish({ status: "created", draft }); await flush();
  assert.equal(h.watcher.getStatus().readyDraftId, draft.id);
  assert.equal(h.timers.size, 1);
});

test("all draft outcomes produce the appropriate ready state", async () => {
  for (const status of ["created", "existing", "source_changed", "not_found", "unverified"] as const) {
    const h = harness(async () => status === "not_found" || status === "unverified" ? { status } : { status, draft });
    h.watcher.start(); await flush();
    assert.equal(h.watcher.getStatus().readyDraftId, status === "created" || status === "existing" ? draft.id : null);
    assert.equal(h.timers.size, 1);
    h.watcher.stop();
  }
});

test("check failure is redacted and a later scheduled check recovers", async () => {
  let count = 0;
  const h = harness(async () => {
    if (++count === 1) throw new Error("Synthetic private network details");
    return { status: "existing", draft };
  });
  h.watcher.start(); await flush();
  assert.match(h.watcher.getStatus().message, /will retry/);
  assert.doesNotMatch(h.watcher.getStatus().message, /private network/);
  h.tick(); await flush();
  assert.equal(h.watcher.getStatus().readyDraftId, draft.id);
});

test("stop aborts active work and ignores its late success", async () => {
  let finish!: (outcome: CelticsDraftWorkflowOutcome) => void;
  const h = harness(() => new Promise(resolve => { finish = resolve; }));
  h.watcher.start(); h.watcher.stop();
  assert.equal(h.signals[0]!.aborted, true);
  assert.equal(h.watcher.getStatus().checking, true);
  finish({ status: "created", draft }); await flush();
  assert.equal(h.watcher.getStatus().readyDraftId, null);
  assert.equal(h.watcher.getStatus().lastCheckedAt, null);
  assert.equal(h.watcher.getStatus().checking, false);
  assert.equal(h.timers.size, 0);
  assert.equal(h.watcher.getStatus().message, "The Celtics watcher is off.");
});

test("stop then start waits for the previous request without accepting its result", async () => {
  let finish!: (outcome: CelticsDraftWorkflowOutcome) => void;
  const h = harness(() => new Promise(resolve => { finish = resolve; }));
  h.watcher.start(); h.watcher.stop(); h.watcher.start();
  assert.equal(h.signals.length, 1);
  finish({ status: "created", draft }); await flush();
  assert.equal(h.watcher.getStatus().readyDraftId, null);
  assert.equal(h.watcher.getStatus().enabled, true);
  h.tick();
  assert.equal(h.signals.length, 2);
  assert.equal(h.signals[1]!.aborted, false);
  h.watcher.stop(); finish({ status: "not_found" }); await flush();
  assert.equal(h.timers.size, 0);
});

test("invalid intervals are rejected before checks or timers", () => {
  for (const interval of [NaN, Infinity, -1, 0, 999, 1000.5, 2_147_483_648]) {
    assert.throws(() => harness(undefined, interval), /whole number between/);
  }
});
