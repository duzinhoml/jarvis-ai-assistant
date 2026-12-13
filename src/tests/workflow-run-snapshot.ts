import { test } from "node:test";
import assert from "node:assert/strict";
import { parseWorkflowRun } from "../workflows/runSnapshot.js";
import type { WorkflowRun } from "../workflows/runTypes.js";

const id = "12345678-1234-4234-8234-123456789abc";
const completed = (): WorkflowRun => ({
  id, status: "completed", result: {
    status: "completed", briefing: "Synthetic briefing.",
    steps: ["open_workspace", "read_checkpoint", "read_git_status", "prepare_briefing"].map(step => ({
      step: step as "open_workspace" | "read_checkpoint" | "read_git_status" | "prepare_briefing",
      status: "completed", message: "Synthetic outcome.",
    })),
  },
});

test("run snapshots accept optional session requests and clone their goal", () => {
  assert.ok(parseWorkflowRun({ id, status: "running" }));
  assert.ok(parseWorkflowRun({ id, status: "running", request: {} }));
  const source = { id, status: "running", request: { goal: "Practice React" } };
  const parsed = parseWorkflowRun(source)!;
  assert.deepEqual(parsed.request, source.request);
  parsed.request!.goal = "Changed clone";
  assert.equal(source.request.goal, "Practice React");
});

test("run snapshots reject invalid session request fields", () => {
  for (const request of [null, [], "Practice React", 42, { extra: true },
    { goal: false }, { goal: "x".repeat(301) }]) {
    assert.equal(parseWorkflowRun({ id, status: "running", request }), undefined);
  }
});

test("run snapshot parser accepts running and terminal snapshots and clones nested results", () => {
  assert.deepEqual(parseWorkflowRun({ id, status: "running" }), { id, status: "running" });
  for (const status of ["failed", "cancelled"] as const) {
    assert.deepEqual(parseWorkflowRun({ id, status, message: "Synthetic manager exception." }),
      { id, status, message: "Synthetic manager exception." });
    const run = { id, status, result: { status, steps: [
      { step: "read_git_status", status, message: "Synthetic failure or cancellation." },
      { step: "prepare_briefing", status: "skipped", message: "Skipped." },
    ] } };
    assert.deepEqual(parseWorkflowRun(run), run);
  }
  const source = completed();
  const parsed = parseWorkflowRun(source)!;
  assert.deepEqual(parsed, source);
  parsed.result!.steps[0]!.message = "Changed clone";
  parsed.result!.briefing = "Changed briefing";
  assert.equal(source.result!.steps[0]!.message, "Synthetic outcome.");
  assert.equal(source.result!.briefing, "Synthetic briefing.");
});

test("run snapshot parser rejects invalid roots, IDs, statuses, and falsy message values", () => {
  for (const value of [undefined, null, [], "run", 0, {},
    { id: "not-an-id", status: "running" }, { id, status: "unknown" },
    ...[0, false, null, [], {}].map(message => ({ id, status: "running", message })),
  ]) assert.equal(parseWorkflowRun(value), undefined);
  assert.ok(parseWorkflowRun({ id, status: "failed", message: "" }));
});

test("run snapshot parser rejects invalid result shapes and mismatched final statuses", () => {
  for (const result of [null, false, 0, "", [], {},
    { status: "running", steps: [] }, { status: "cancelled", steps: [] },
    { status: "failed", steps: "invalid" }, { status: "failed", steps: [], briefing: 0 },
  ]) assert.equal(parseWorkflowRun({ id, status: "failed", result }), undefined);
  assert.equal(parseWorkflowRun({ id, status: "running", result: completed().result }), undefined);
});

test("run snapshot parser checks every step even when briefing is absent", () => {
  const valid = { step: "read_checkpoint", status: "completed", message: "Read." };
  for (const step of [null, [], false, "step", {},
    { ...valid, step: "unknown" }, { ...valid, status: "unknown" },
    { ...valid, message: false },
  ]) assert.equal(parseWorkflowRun({ id, status: "failed", result: {
    status: "failed", steps: [valid, step],
  } }), undefined);
});

test("completed snapshots require a usable briefing and no unsuccessful step", () => {
  assert.equal(parseWorkflowRun({ id, status: "completed" }), undefined);
  for (const briefing of [undefined, "", " \n\t ", false]) {
    const run = completed();
    const result = { ...run.result, briefing };
    assert.equal(parseWorkflowRun({ ...run, result }), undefined);
  }
  for (const status of ["failed", "cancelled", "skipped"] as const) {
    const run = completed();
    run.result!.steps[1]!.status = status;
    assert.equal(parseWorkflowRun(run), undefined);
  }
});
