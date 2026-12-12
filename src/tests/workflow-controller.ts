import { test } from "node:test";
import assert from "node:assert/strict";
import { deferred } from "./helpers/request-harness.js";
import { voiceHarness, flushVoiceTasks } from "./helpers/voice-harness.js";
import type { WorkflowResult } from "../workflows/types.js";
import type { WorkflowClientOutcome } from "../workflows/runTypes.js";

const completed = (): WorkflowResult => ({ status: "completed", steps: [
  { step: "open_workspace", status: "completed", message: "Opening request accepted." },
  { step: "read_checkpoint", status: "completed", message: "Checkpoint read." },
  { step: "read_git_status", status: "completed", message: "Git status summarized." },
  { step: "prepare_briefing", status: "completed", message: "Briefing prepared." },
], briefing: "Next step: Connect the workflow." });

const finishedOutcome = (result: WorkflowResult): WorkflowClientOutcome => ({
  status: "finished", run: { id: "12345678-1234-4234-8234-123456789abc", status: result.status, result },
});

test("workflow command speaks once, clears memory context, and bypasses ordinary execution", async () => {
  const voice = await voiceHarness({
    classify: async input => input === "prepare coding" ? { status: "COMMAND", command: "PREPARE_CODING_SESSION" } : { status: "NONE" },
    workflowClient: async () => finishedOutcome(completed()),
    conversation: async call => ({ userMessage: call.input, aiResponse: "Synthetic answer.", completionTimestamp: "2026-12-09T12:00:00.000Z" }),
  });
  try {
    await voice.startCommand("Describe my rover");
    await voice.startCommand("prepare coding");
    assert.equal(voice.workflowSignals.length, 1);
    assert.ok(voice.workflowSignals[0]);
    assert.deepEqual(voice.executed, []);
    assert.equal(voice.spoken.length, 1);
    assert.ok(voice.spoken[0]?.includes("request was accepted"));
    assert.ok(voice.spoken[0]?.includes("Next step: Connect the workflow."));
    await voice.startCommand("What about its purpose?");
    assert.equal(voice.conversations.at(-1)?.memorySubjectRequest, null);
    assert.deepEqual(voice.errors, []);
  } finally { await voice.shutdown(); }
});

test("failed workflow reports the failed step rather than claiming completion", async () => {
  const voice = await voiceHarness({
    classify: async () => ({ status: "COMMAND", command: "PREPARE_CODING_SESSION" }),
    workflowClient: async () => finishedOutcome({ status: "failed", steps: [
      { step: "read_checkpoint", status: "failed", message: "The project checkpoint could not be read." },
    ] }),
  });
  try {
    await voice.startCommand("prepare coding");
    assert.equal(voice.spoken.length, 1);
    assert.ok(voice.spoken[0]?.includes("checkpoint could not be read"));
    assert.ok(!voice.spoken[0]?.includes("request was accepted"));
    assert.deepEqual(voice.executed, []);
  } finally { await voice.shutdown(); }
});

test("interruption aborts workflow ownership and suppresses a stale successful briefing", async () => {
  const pending = deferred<WorkflowResult>();
  const voice = await voiceHarness({
    classify: async input => ({ status: "COMMAND", command: input === "prepare coding" ? "PREPARE_CODING_SESSION" : "GET_TIME" }),
    workflowClient: async () => finishedOutcome(await pending.promise),
  });
  try {
    await voice.startCommand("prepare coding");
    await voice.checkWake("Jarvis, what time is it?");
    assert.equal(voice.workflowSignals[0]?.aborted, true);
    await voice.finishCommand("what time is it?");
    pending.resolve(completed());
    await flushVoiceTasks();
    assert.deepEqual(voice.executed, ["GET_TIME"]);
    assert.deepEqual(voice.spoken, ["Synthetic time answer"]);
  } finally { pending.resolve(completed()); await voice.shutdown(); }
});

test("workflow service failures and busy responses speak once without local execution fallback", async () => {
  for (const status of ["busy", "unavailable", "unconfirmed"] as const) {
    const voice = await voiceHarness({
      classify: async () => ({ status: "COMMAND", command: "PREPARE_CODING_SESSION" }),
      workflowClient: async () => ({ status }),
    });
    try {
      await voice.startCommand("prepare coding");
      assert.equal(voice.workflowSignals.length, 1);
      assert.equal(voice.spoken.length, 1);
      assert.deepEqual(voice.executed, []);
      assert.deepEqual(voice.errors, []);
      const diagnostic = voice.logs.find(entry => entry[0] === "[workflow-client]");
      assert.ok(diagnostic);
      assert.equal((diagnostic[1] as { status: string }).status, status);
      const expected = status === "busy" ? /already running/ : status === "unavailable"
        ? /Start the JARVIS web server/ : /Check the workflow page before trying again/;
      assert.match(voice.spoken[0]!, expected);
    } finally { await voice.shutdown(); }
  }
});

test("caller-cancelled and browser-cancelled workflow outcomes remain silent", async () => {
  const outcomes: WorkflowClientOutcome[] = [
    { status: "cancelled" },
    finishedOutcome({ status: "cancelled", steps: [] }),
  ];
  for (const outcome of outcomes) {
    const voice = await voiceHarness({
      classify: async () => ({ status: "COMMAND", command: "PREPARE_CODING_SESSION" }),
      workflowClient: async () => outcome,
    });
    try {
      await voice.startCommand("prepare coding");
      assert.deepEqual(voice.spoken, []);
      assert.deepEqual(voice.executed, []);
      assert.deepEqual(voice.errors, []);
    } finally { await voice.shutdown(); }
  }
});
