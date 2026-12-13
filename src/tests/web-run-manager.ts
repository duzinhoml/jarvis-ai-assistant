import { test } from "node:test";
import assert from "node:assert/strict";
import { createWorkflowRunManager } from "../web/runManager.js";
import type { WorkflowResult } from "../workflows/types.js";
import { deferred } from "./helpers/request-harness.js";

async function flush() {
  for (let index = 0; index < 10; index++) await Promise.resolve();
}

test("session goals are isolated from caller, executor, and returned snapshot mutations", async () => {
  const pending = deferred<WorkflowResult>();
  const manager = createWorkflowRunManager(async (_signal, request) => {
    assert.equal(request?.goal, "Practice React");
    request!.goal = "Executor mutation";
    return pending.promise;
  });
  const input = { goal: "Practice React" };
  const run = manager.startRun(undefined, input)!;
  input.goal = "Caller mutation";
  run.request!.goal = "Snapshot mutation";
  assert.equal(manager.getRun(run.id)?.request?.goal, "Practice React");
  pending.resolve({ status: "completed", steps: [], briefing: "Prepared." });
  await flush();
  assert.equal(manager.getRun(run.id)?.request?.goal, "Practice React");
});

test("admission replay preserves its original goal and later goal-free runs stay empty", async () => {
  let calls = 0;
  const manager = createWorkflowRunManager(async () => {
    calls++;
    return { status: "completed", steps: [], briefing: "Prepared." };
  });
  const admission = { ...manager.getAdmissionState(), id: "12345678-1234-4234-8234-123456789abc" };
  const first = manager.startRun(admission, { goal: "Practice React" })!;
  await flush();
  const replay = manager.startRun(admission, { goal: "Replacement goal" })!;
  assert.equal(replay.id, first.id);
  assert.equal(replay.request?.goal, "Practice React");
  assert.equal(calls, 1);
  const next = manager.startRun()!;
  assert.equal("request" in next, false);
  await flush();
  assert.equal(calls, 2);
  assert.equal(manager.getRun(first.id)?.request?.goal, "Practice React");
});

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

test("run-ID lookup preserves an earlier outcome when a newer run becomes current", async () => {
  let number = 0;
  const manager = createWorkflowRunManager(async () => ({
    status: "completed", steps: [], briefing: `Synthetic result ${++number}`,
  }));
  assert.equal(manager.getRun("missing"), undefined);
  const first = manager.startRun()!;
  assert.equal(manager.getRun(first.id)?.status, "running");
  await flush();
  const second = manager.startRun()!;
  await flush();
  assert.equal(manager.getCurrentRun()?.id, second.id);
  assert.equal(manager.getRun(first.id)?.result?.briefing, "Synthetic result 1");
  assert.equal(manager.getRun(second.id)?.result?.briefing, "Synthetic result 2");
  const snapshot = manager.getRun(first.id)!;
  snapshot.status = "failed";
  snapshot.result!.briefing = "Changed outside the manager";
  assert.equal(manager.getRun(first.id)?.status, "completed");
  assert.equal(manager.getRun(first.id)?.result?.briefing, "Synthetic result 1");
});

test("bounded history evicts oldest completed runs while retaining the active run", async () => {
  const pending = deferred<WorkflowResult>();
  let calls = 0;
  const manager = createWorkflowRunManager(async () => {
    if (++calls === 22) return pending.promise;
    return { status: "completed", steps: [] };
  });
  const ids: string[] = [];
  for (let i = 0; i < 21; i++) {
    ids.push(manager.startRun()!.id);
    await flush();
  }
  assert.equal(manager.getRun(ids[0]!), undefined);
  assert.equal(ids.filter(id => manager.getRun(id) !== undefined).length, 20);
  const active = manager.startRun()!;
  assert.equal(manager.getRun(ids[1]!), undefined);
  assert.equal(manager.getRun(active.id)?.status, "running");
  assert.equal(manager.startRun(), undefined);
  assert.equal(manager.cancelRun(ids.at(-1)!), false);
  assert.equal(manager.getRun(active.id)?.status, "running");
  pending.resolve({ status: "completed", steps: [] });
  await flush();
  assert.equal(manager.getRun(active.id)?.status, "completed");
});

test("an admission ID is idempotent before and after completion, even while another run is active", async () => {
  let calls = 0;
  const manager = createWorkflowRunManager(async () => { calls++; return { status: "completed", steps: [] }; });
  const admission = { ...manager.getAdmissionState(), id: "12345678-1234-4234-8234-123456789abc" };
  const first = manager.startRun(admission)!;
  assert.equal(manager.startRun(admission)?.id, first.id);
  assert.equal(calls, 1);
  await flush();
  const next = manager.startRun()!;
  assert.equal(manager.startRun(admission)?.status, "completed");
  assert.equal(manager.getCurrentRun()?.id, next.id);
  assert.equal(calls, 2);
  await flush();
});

test("cancellation fences a delayed admission even after its cancelled record is evicted", async () => {
  let calls = 0;
  const manager = createWorkflowRunManager(async () => { calls++; return { status: "completed", steps: [] }; });
  const admission = { ...manager.getAdmissionState(), id: "12345678-1234-4234-8234-123456789abc" };
  assert.equal(manager.cancelAdmission(admission), true);
  assert.equal(manager.startRun(admission)?.status, "cancelled");
  assert.equal(calls, 0);
  for (let i = 0; i < 21; i++) { manager.startRun(); await flush(); }
  assert.equal(manager.getRun(admission.id), undefined);
  assert.equal(manager.startRun(admission), undefined);
  assert.equal(calls, 21);
});

test("an admission cannot be reused on a restarted service or cancel its new work", () => {
  const old = createWorkflowRunManager(async () => ({ status: "completed", steps: [] }));
  const admission = { ...old.getAdmissionState(), id: "12345678-1234-4234-8234-123456789abc" };
  let calls = 0;
  const current = createWorkflowRunManager(async () => { calls++; return { status: "completed", steps: [] }; });
  assert.equal(current.startRun(admission), undefined);
  assert.equal(current.cancelAdmission(admission), false);
  assert.equal(calls, 0);
});

test("a cancelled unused admission cannot cancel a browser run that consumed its slot", async () => {
  const pending = deferred<WorkflowResult>();
  let signal: AbortSignal | undefined;
  const manager = createWorkflowRunManager(async value => { signal = value; return pending.promise; });
  const admission = { ...manager.getAdmissionState(), id: "12345678-1234-4234-8234-123456789abc" };
  const browser = manager.startRun()!;
  assert.equal(manager.cancelAdmission(admission), true);
  assert.equal(manager.startRun(admission), undefined);
  assert.equal(signal?.aborted, false);
  assert.equal(manager.getCurrentRun()?.id, browser.id);
  pending.resolve({ status: "completed", steps: [] }); await flush();
});

test("cancellation records remain bounded without evicting an older active run", async () => {
  const pending = deferred<WorkflowResult>();
  const manager = createWorkflowRunManager(() => pending.promise);
  const active = manager.startRun()!;
  const ids: string[] = [];
  for (let i = 0; i < 25; i++) {
    const id = `12345678-1234-4234-8234-${String(i).padStart(12, "0")}`;
    ids.push(id);
    assert.equal(manager.cancelAdmission({ ...manager.getAdmissionState(), id }), true);
  }
  assert.equal(manager.getRun(active.id)?.status, "running");
  assert.equal(manager.getCurrentRun()?.id, active.id);
  assert.equal(ids.filter(id => manager.getRun(id)).length, 19);
  pending.resolve({ status: "completed", steps: [] }); await flush();
});
