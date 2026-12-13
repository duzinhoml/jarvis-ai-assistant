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

test("a null handoff preserves the original briefing exactly", async () => {
  const config = { workspacePath: "/synthetic/project" };
  const dependencies = {
    openWorkspace: async () => {}, readCheckpoint: async () => validCheckpoint,
    readGitStatus: async () => "# branch.head main\0",
  };
  const original = await prepareCodingSession(config, dependencies);
  const empty = await prepareCodingSession(config, dependencies, undefined, undefined, null);
  assert.deepEqual(empty, original);
  assert.ok(empty.briefing?.startsWith("Git branch: main"));
});

test("saved handoff content stays complete and literal between the goal and Git briefing", async () => {
  const content = "Completed: <strong>Goals</strong>.\n\nNext: " + "x".repeat(1800);
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => { calls.push("open"); },
    readCheckpoint: async () => { calls.push("checkpoint"); return validCheckpoint; },
    readGitStatus: async () => { calls.push("git"); return "# branch.head main\0"; },
  }, undefined, { goal: "Practice React" }, { content, updatedAt: "2026-12-13T15:30:00.000Z" });
  assert.equal(result.status, "completed");
  assert.ok(result.briefing?.startsWith(`Session goal: Practice React\n\nSaved handoff:\n${content}\n\nGit branch: main`));
  assert.deepEqual(calls, ["open", "checkpoint", "git"]);
});

test("an empty session request preserves the original briefing exactly", async () => {
  const dependencies = {
    openWorkspace: async () => {},
    readCheckpoint: async () => validCheckpoint,
    readGitStatus: async () => "# branch.head main\0",
  };
  const config = { workspacePath: "/synthetic/project" };
  const original = await prepareCodingSession(config, dependencies);
  const empty = await prepareCodingSession(config, dependencies, undefined, {});
  assert.equal(original.status, "completed");
  assert.deepEqual(empty, original);
  assert.ok(empty.briefing?.startsWith("Git branch: main"));
});

test("a session goal is included in full without changing checkpoint actions", async () => {
  const calls: string[] = [];
  const goal = "Practice React. " + "x".repeat(280);
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => { calls.push("open"); },
    readCheckpoint: async () => { calls.push("checkpoint"); return validCheckpoint; },
    readGitStatus: async () => { calls.push("git"); return "# branch.head main\0"; },
  }, undefined, { goal });
  assert.equal(result.status, "completed");
  assert.deepEqual(calls, ["open", "checkpoint", "git"]);
  assert.ok(result.briefing?.startsWith(`Session goal: ${goal}\n\nGit branch: main`));
  assert.ok(result.briefing?.includes("Next step: Connect the workflow."));
});

test("successful coding preparation opens, reads, and returns a factual briefing in order", async () => {
  const controller = new AbortController();
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      calls.push("git");
      return "# branch.head main\0";
    },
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
  assert.deepEqual(calls, ["open", "read", "git"]);
  assert.equal(result.status, "completed");
  assert.deepEqual(result.steps.map(step => [step.step, step.status]), [
    ["open_workspace", "completed"], ["read_checkpoint", "completed"],
    ["read_git_status", "completed"], ["prepare_briefing", "completed"],
  ]);
  assert.ok(result.briefing?.includes("Next step: Connect the workflow."));
  assert.ok(result.briefing?.startsWith("Git branch: main"));
  assert.ok(result.briefing?.includes("Untracked files: 0\n\nCurrent milestone:"));
  assert.ok(result.steps[0]?.message.includes("accepted the request"));
});

test("Git process failures preserve completed steps and never announce clean status or raw errors", async () => {
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => {}, readCheckpoint: async () => validCheckpoint,
    readGitStatus: async () => { throw new Error("Synthetic private process stderr"); },
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "failed", "skipped"]);
  assert.equal(result.steps[2]?.step, "read_git_status");
  assert.equal(result.briefing, undefined);
  assert.ok(!JSON.stringify(result).includes("private process stderr"));
});

test("invalid or conflicted Git output fails its own step and skips briefing", async () => {
  for (const content of ["", "# branch.head main", "# branch.head main\0u UU synthetic conflict\0"]) {
    const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
      openWorkspace: async () => {}, readCheckpoint: async () => validCheckpoint,
      readGitStatus: async () => content,
    });
    assert.equal(result.status, "failed");
    assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "failed", "skipped"]);
    assert.match(result.steps[2]!.message, /invalid or contained unsupported/);
    assert.equal(result.briefing, undefined);
  }
});

test("Git cancellation suppresses both rejected and late successful output", async () => {
  for (const rejects of [false, true]) {
    const controller = new AbortController();
    const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
      openWorkspace: async () => {}, readCheckpoint: async () => validCheckpoint,
      readGitStatus: async (path, signal) => {
        assert.equal(path, "/synthetic/project"); assert.equal(signal, controller.signal);
        controller.abort();
        if (rejects) throw new DOMException("Synthetic cancellation", "AbortError");
        return "# branch.head main\0";
      },
    }, controller.signal);
    assert.equal(result.status, "cancelled");
    assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "cancelled", "skipped"]);
    assert.equal(result.briefing, undefined);
  }
});

test("combined briefing reports independent counts and omits Git filenames and commit metadata", async () => {
  const hash = "a".repeat(40);
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    openWorkspace: async () => {}, readCheckpoint: async () => validCheckpoint,
    readGitStatus: async () => `# branch.oid ${hash}\0# branch.head (detached)\0`
      + `1 MM N... 100644 100644 100644 ${hash} ${hash} synthetic-private-name.ts\0`
      + "? synthetic-untracked-name.ts\0",
  });
  assert.equal(result.status, "completed");
  assert.match(result.briefing!, /Git branch: detached HEAD/);
  for (const label of ["Staged files: 1", "Unstaged files: 1", "Untracked files: 1"]) {
    assert.ok(result.briefing?.includes(label));
  }
  assert.ok(!result.briefing?.includes("synthetic-private-name"));
  assert.ok(!result.briefing?.includes("synthetic-untracked-name"));
  assert.ok(!result.briefing?.includes(hash));
});

test("invalid checkpoint content fails briefing preparation without undoing completed operations", async () => {
  for (const content of ["", "## Next small step\nIncomplete.", `${validCheckpoint}\n## Known blockers\nDuplicate.`]) {
    const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
      readGitStatus: async () => "# branch.head main\0",
      openWorkspace: async () => {}, readCheckpoint: async () => content,
    });
    assert.equal(result.status, "failed");
    assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "completed", "failed"]);
    assert.equal(result.briefing, undefined);
  }
});

test("cancellation after a successful read preserves both completed operations without a briefing", async () => {
  const controller = new AbortController();
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async () => {},
    readCheckpoint: async () => { controller.abort(); return validCheckpoint; },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "completed", "cancelled", "skipped"]);
  assert.equal(result.briefing, undefined);
});

test("an already-cancelled coding session performs no external operations", async () => {
  const controller = new AbortController();
  controller.abort();
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async () => { calls.push("open"); },
    readCheckpoint: async () => { calls.push("read"); return "unused"; },
  }, controller.signal);
  assert.deepEqual(calls, []);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(({ step, status }) => ({ step, status })), [
    { step: "open_workspace", status: "cancelled" },
    { step: "read_checkpoint", status: "skipped" },
    { step: "read_git_status", status: "skipped" },
    { step: "prepare_briefing", status: "skipped" },
  ]);
  assert.equal(result.briefing, undefined);
  assert.ok(result.steps.every(step => step.message.length > 0));
});

test("failed workspace opening stops the workflow without reading the checkpoint", async () => {
  const calls: string[] = [];
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async () => { calls.push("open"); throw new Error("Synthetic failure"); },
    readCheckpoint: async () => { calls.push("read"); return "unused"; },
  });
  assert.deepEqual(calls, ["open"]);
  assert.equal(result.status, "failed");
  assert.deepEqual(result.steps.map(step => step.status), ["failed", "skipped", "skipped", "skipped"]);
  assert.equal(result.briefing, undefined);
});

test("cancellation during workspace opening is reported without claiming rollback", async () => {
  const controller = new AbortController();
  let readCalls = 0;
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      controller.abort();
      throw new DOMException("Synthetic cancellation", "AbortError");
    },
    readCheckpoint: async () => { readCalls++; return "unused"; },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["cancelled", "skipped", "skipped", "skipped"]);
  assert.ok(result.steps[0]?.message.includes("may already have opened"));
  assert.equal(readCalls, 0);
});

test("cancellation after an accepted opening preserves that outcome and prevents reading", async () => {
  const controller = new AbortController();
  let readCalls = 0;
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async () => { controller.abort(); },
    readCheckpoint: async () => { readCalls++; return "unused"; },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "cancelled", "skipped", "skipped"]);
  assert.equal(readCalls, 0);
  assert.equal(result.briefing, undefined);
});

test("checkpoint read failure retains the accepted workspace opening", async () => {
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async () => {},
    readCheckpoint: async () => { throw new Error("Synthetic missing checkpoint"); },
  });
  assert.equal(result.status, "failed");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "failed", "skipped", "skipped"]);
  assert.equal(result.briefing, undefined);
});

test("checkpoint read cancellation retains the opening and skips the briefing", async () => {
  const controller = new AbortController();
  const result = await prepareCodingSession({ workspacePath: "/synthetic/project" }, {
    readGitStatus: async () => { throw new Error("Git must not run after an earlier failure or cancellation"); },
    openWorkspace: async () => {},
    readCheckpoint: async (path, signal) => {
      assert.equal(path, "/synthetic/project");
      assert.equal(signal, controller.signal);
      controller.abort();
      throw new DOMException("Synthetic cancellation", "AbortError");
    },
  }, controller.signal);
  assert.equal(result.status, "cancelled");
  assert.deepEqual(result.steps.map(step => step.status), ["completed", "cancelled", "skipped", "skipped"]);
  assert.equal(result.briefing, undefined);
});
