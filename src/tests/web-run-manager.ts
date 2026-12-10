import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkflowRunManager } from "../web/runManager.js";
import type { WorkflowResult } from "../workflows/types.js";
import { deferred } from "./helpers/request-harness.js";

async function flush() {
  for (let index = 0; index < 10; index++) await Promise.resolve();
}

test("run manager permits one execution and retains a cloned final result", async () => {
  const pending = deferred<WorkflowResult>();
  let calls = 0;
  const manager = createWorkflowRunManager(async signal => {
    assert.equal(signal.aborted, false);
    calls++;
    return pending.promise;
  });
  assert.equal(manager.getCurrentRun(), undefined);
  const started = manager.startRun();
  assert.ok(started);
  assert.equal(started.status, "running");
  assert.equal(manager.startRun(), undefined);
  assert.equal(calls, 1);
  started.status = "failed";
  assert.equal(manager.getCurrentRun()?.status, "running");
  const result: WorkflowResult = { status: "completed", steps: [], briefing: "Synthetic briefing." };
  pending.resolve(result);
  await flush();
  assert.equal(manager.getCurrentRun()?.status, "completed");
  result.briefing = "Mutated external result";
  const snapshot = manager.getCurrentRun();
  assert.equal(snapshot?.result?.briefing, "Synthetic briefing.");
  snapshot!.result!.briefing = "Mutated snapshot";
  assert.equal(manager.getCurrentRun()?.result?.briefing, "Synthetic briefing.");
  const next = manager.startRun();
  assert.ok(next);
  assert.notEqual(next.id, started.id);
  await flush();
});

test("unexpected synchronous or asynchronous errors release the slot without leaking details", async () => {
  for (const execute of [
    () => { throw new Error("Private synthetic exception detail"); },
    async () => { throw new Error("Private synthetic exception detail"); },
  ]) {
    const manager = createWorkflowRunManager(execute);
    assert.equal(manager.startRun()?.status, "running");
    await flush();
    const run = manager.getCurrentRun();
    assert.equal(run?.status, "failed");
    assert.equal(run?.result, undefined);
    assert.equal(run?.message, "The workflow stopped unexpectedly. Step outcomes could not be confirmed.");
    assert.ok(!JSON.stringify(run).includes("Private synthetic"));
    assert.ok(manager.startRun());
    await flush();
  }
});

test("known failure retains step outcomes and executor cancellation removes a late briefing", async () => {
  for (const status of ["failed", "cancelled"] as const) {
    const result: WorkflowResult = {
      status, steps: [{ step: "read_checkpoint", status, message: "Synthetic outcome." }],
      ...(status === "cancelled" ? { briefing: "Must not display" } : {}),
    };
    const manager = createWorkflowRunManager(async () => result);
    manager.startRun();
    await flush();
    const run = manager.getCurrentRun();
    assert.equal(run?.status, status);
    assert.equal(run?.result?.steps[0]?.status, status);
    assert.equal(run?.result?.briefing, undefined);
  }
});

test("cancellation targets one run and retains its slot until settlement", async () => {
  const pending = deferred<WorkflowResult>();
  let signal: AbortSignal | undefined;
  const manager = createWorkflowRunManager(async requestSignal => {
    signal = requestSignal;
    return pending.promise;
  });
  assert.equal(manager.cancelRun("missing"), false);
  const started = manager.startRun();
  assert.ok(started);
  assert.equal(manager.cancelRun("wrong-id"), false);
  assert.equal(signal?.aborted, false);
  assert.equal(manager.cancelRun(started.id), true);
  assert.equal(signal?.aborted, true);
  assert.equal(manager.getCurrentRun()?.status, "running");
  assert.equal(manager.startRun(), undefined);
  assert.equal(manager.cancelRun(started.id), true);
  pending.resolve({ status: "completed", steps: [], briefing: "Late briefing" });
  await flush();
  assert.equal(manager.getCurrentRun()?.status, "cancelled");
  assert.equal(manager.getCurrentRun()?.result?.status, "cancelled");
  assert.equal(manager.getCurrentRun()?.result?.briefing, undefined);
  assert.equal(manager.cancelRun(started.id), false);
  const next = manager.startRun();
  assert.ok(next);
  assert.equal(manager.cancelRun(started.id), false);
  await flush();
});

test("an exception after requested cancellation is reported as cancellation", async () => {
  const pending = deferred<WorkflowResult>();
  const manager = createWorkflowRunManager(() => pending.promise);
  const started = manager.startRun();
  assert.ok(started);
  manager.cancelRun(started.id);
  pending.resolve(Promise.reject(new Error("Synthetic cancellation detail")));
  await flush();
  assert.equal(manager.getCurrentRun()?.status, "cancelled");
  assert.equal(manager.getCurrentRun()?.message, "The workflow was cancelled. Some actions may already have completed.");
  assert.equal(manager.getCurrentRun()?.result, undefined);
  assert.ok(manager.startRun());
  await flush();
});
