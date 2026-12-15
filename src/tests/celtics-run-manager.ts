import { test } from "node:test";
import assert from "node:assert/strict";
import { createCelticsDraftRunManager } from "../celtics/runManager.js";
import type { CelticsDraftWorkflowOutcome } from "../celtics/types.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}
async function flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); }

test("cancellation owns one run and keeps its slot until late execution settles", async () => {
  for (const rejects of [false, true]) {
    const pending = deferred<CelticsDraftWorkflowOutcome>();
    let signal: AbortSignal | undefined;
    const manager = createCelticsDraftRunManager(async value => { signal = value; return pending.promise; });
    assert.equal(manager.cancelRun("missing"), false);
    manager.startRun("owned");
    assert.equal(manager.cancelRun("other"), false);
    assert.equal(signal?.aborted, false);
    assert.equal(manager.cancelRun("owned"), true);
    assert.equal(signal?.aborted, true);
    assert.equal(manager.getCurrentRun()?.status, "running");
    assert.equal(manager.startRun("replacement"), undefined);
    if (rejects) pending.reject(new Error("Synthetic aborted source failure"));
    else pending.resolve({ status: "not_found" });
    await flush();
    const run = manager.getRun("owned")!;
    assert.equal(run.status, "cancelled");
    assert.equal(run.outcome, undefined);
    assert.equal(run.message, "The Celtics draft request was cancelled. A draft may already have been saved.");
    assert.equal(manager.cancelRun("owned"), false);
    assert.ok(manager.startRun("replacement"));
    await flush();
  }
});

test("run history evicts oldest terminal runs while retaining the active run and recent IDs", async () => {
  const pending = deferred<CelticsDraftWorkflowOutcome>();
  let hold = false;
  const manager = createCelticsDraftRunManager(async () => hold ? pending.promise : { status: "not_found" });
  for (let i = 0; i < 25; i++) { manager.startRun(`run-${i}`); await flush(); }
  assert.equal(manager.getRun("run-4"), undefined);
  assert.ok(manager.getRun("run-5"));
  hold = true;
  manager.startRun("active");
  assert.equal(manager.getRun("run-5"), undefined);
  assert.ok(manager.getRun("run-6"));
  assert.equal(manager.getRun("active")?.status, "running");
  assert.equal(manager.startRun("run-6")?.id, "run-6");
  assert.equal(manager.getCurrentRun()?.id, "active");
  pending.resolve({ status: "unverified" }); await flush();
  assert.equal(manager.getRun("active")?.status, "completed");
});

test("Celtics run retries return their retained ID and cannot start duplicate work", async () => {
  const pending = deferred<CelticsDraftWorkflowOutcome>();
  let calls = 0;
  const manager = createCelticsDraftRunManager(async signal => {
    assert.equal(signal.aborted, false); calls++; return pending.promise;
  });
  assert.equal(manager.getCurrentRun(), undefined);
  assert.equal(manager.getRun("missing"), undefined);
  const first = manager.startRun("first")!;
  assert.deepEqual(first, { id: "first", status: "running" });
  first.status = "failed";
  assert.equal(manager.getRun("first")?.status, "running");
  assert.equal(manager.startRun("second"), undefined);
  assert.equal(manager.startRun("first")?.id, "first");
  assert.equal(calls, 1);
  pending.resolve({ status: "not_found" }); await flush();
  assert.equal(manager.getRun("first")?.status, "completed");
  assert.equal(manager.startRun("second")?.id, "second");
  assert.equal(manager.startRun("first")?.id, "first");
  assert.equal(calls, 2);
  await flush();
});

test("Celtics run outcomes are cloned independently of executors and readers", async () => {
  const outcome: CelticsDraftWorkflowOutcome = { status: "unverified" };
  const manager = createCelticsDraftRunManager(async () => outcome);
  manager.startRun("first"); await flush();
  Object.assign(outcome, { status: "not_found" });
  const saved = manager.getRun("first")!;
  assert.deepEqual(saved.outcome, { status: "unverified" });
  saved.outcome = { status: "not_found" };
  assert.deepEqual(manager.getRun("first")?.outcome, { status: "unverified" });
});

test("Celtics run failures release ownership without exposing raw errors", async () => {
  for (const execute of [
    () => { throw new Error("Synthetic private failure detail"); },
    async () => { throw new Error("Synthetic private failure detail"); },
  ]) {
    const manager = createCelticsDraftRunManager(execute);
    assert.equal(manager.startRun("first")?.status, "running");
    await flush();
    const run = manager.getRun("first")!;
    assert.equal(run.status, "failed");
    assert.equal(run.message, "The Celtics draft could not be prepared. No result was confirmed.");
    assert.equal(run.outcome, undefined);
    assert.ok(!JSON.stringify(run).includes("private"));
    assert.ok(manager.startRun("second")); await flush();
  }
});
