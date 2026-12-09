import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareCodingSession } from "../workflows/codingSession.js";

const validCheckpoint = `# Checkpoint
## Current milestone and goal
Prepare a coding session.
## Last completed step
Defined workflow types.
## Next small step
Connect the workflow.
## Known blockers
None.
`;

test("successful coding preparation opens, reads, and returns a factual briefing in order", async () => {
  const controller = new AbortController();
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      calls.push("open");
    },
    readCheckpoint: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      calls.push("read");
      return validCheckpoint;
    },
  }, controller.signal);
  assert.deepEqual(calls, ["open", "read"]);
  assert.equal(result.status, "completed");
  assert.deepEqual(result.steps.map(step => [step.step, step.status]), [
    ["open_workspace", "completed"], ["read_checkpoint", "completed"], ["prepare_briefing", "completed"],
  ]);
  assert.ok(result.briefing?.includes("Next step: Connect the workflow."));
  assert.ok(result.steps[0]?.message.includes("accepted the request"));
});

test("invalid checkpoint content fails briefing preparation without undoing completed operations", async () => {
  for (const content of ["", "## Next small step\nIncomplete.", `${validCheckpoint}\n## Known blockers\nDuplicate.`]) {
    const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
      openWorkspace: async () => {}, readCheckpoint: async () => content,
    });
    assert.equal(result.status, "failed");
    assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "failed"]);
    assert.equal(result.briefing, undefined);
  }
});

test("cancellation after a successful read preserves both completed operations without a briefing", async () => {
  const controller = new AbortController();
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => {},
    readCheckpoint: async () => { controller.abort(); return validCheckpoint; },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "cancelled"]);
  assert.equal(result.briefing, undefined);
});

test("an already-cancelled coding session performs no external operations", async () => {
  const controller = new AbortController();
  controller.abort();
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => { calls.push("open"); },
    readCheckpoint: async () => { calls.push("read"); return "unused"; },
  }, controller.signal);
  assert.deepEqual(calls, []);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(({ step, status }) => ({ step, status })), [
    { step: "open_workspace", status: "cancelled" },
    { step: "read_checkpoint", status: "skipped" },
    { step: "prepare_briefing", status: "skipped" },
  ]);
  assert.equal(result.briefing, undefined);
  assert.ok(result.steps.every(step => step.message.length > 0));
});

test("failed workspace opening stops the workflow without reading the checkpoint", async () => {
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => { calls.push("open"); throw new Error("Synthetic failure"); },
    readCheckpoint: async () => { calls.push("read"); return "unused"; },
  });
  assert.deepEqual(calls, ["open"]);
  assert.equal(result.status, "failed");
  assert.deepEqual(result.steps.map(step => step.status), ["failed", "skipped", "skipped"]);
  assert.equal(result.briefing, undefined);
});

test("cancellation during workspace opening is reported without claiming rollback", async () => {
  const controller = new AbortController();
  let readCalls = 0;
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      controller.abort();
      throw new DOMException("Synthetic cancellation", "AbortError");
    },
    readCheckpoint: async () => { readCalls++; return "unused"; },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["cancelled", "skipped", "skipped"]);
  assert.ok(result.steps[0]?.message.includes("may already have opened"));
  assert.equal(readCalls, 0);
});

test("cancellation after an accepted opening preserves that outcome and prevents reading", async () => {
  const controller = new AbortController();
  let readCalls = 0;
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => { controller.abort(); },
    readCheckpoint: async () => { readCalls++; return "unused"; },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "cancelled", "skipped"]);
  assert.equal(readCalls, 0);
  assert.equal(result.briefing, undefined);
});

test("checkpoint read failure retains the accepted workspace opening", async () => {
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => {},
    readCheckpoint: async () => { throw new Error("Synthetic missing checkpoint"); },
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "failed", "skipped"]);
  assert.equal(result.briefing, undefined);
});

test("checkpoint read cancellation retains the opening and skips the briefing", async () => {
  const controller = new AbortController();
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => {},
    readCheckpoint: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      controller.abort();
      throw new DOMException("Synthetic cancellation", "AbortError");
    },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "cancelled", "skipped"]);
  assert.equal(result.briefing, undefined);
});
