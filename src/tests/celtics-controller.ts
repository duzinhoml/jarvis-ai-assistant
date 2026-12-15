import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceHarness, flushVoiceTasks } from "./helpers/voice-harness.js";
import { deferred } from "./helpers/request-harness.js";
import { matchDirectCommand } from "../commands/direct.js";
import { isValidLocalCommand } from "../commands/router.js";
import type { CelticsDraftClientOutcome } from "../celtics/runTypes.js";

const completed: CelticsDraftClientOutcome = {
  status: "finished", run: { id: "12345678-1234-4234-8234-123456789abc", status: "completed", outcome: { status: "not_found" } },
};

test("Celtics direct routing accepts the explicit request without matching negations or questions", () => {
  assert.equal(matchDirectCommand("Draft a Celtics final-score post!"), "DRAFT_CELTICS_FINAL_SCORE");
  assert.equal(isValidLocalCommand("DRAFT_CELTICS_FINAL_SCORE"), true);
  assert.equal(matchDirectCommand("Don't draft a Celtics final-score post"), null);
  assert.equal(matchDirectCommand("How do I draft a Celtics final-score post?"), null);
});

test("Celtics voice command speaks once through the client, bypasses ordinary execution, and clears subject context", async () => {
  const voice = await voiceHarness({
    classify: async input => input === "draft celtics" ? { status: "COMMAND", command: "DRAFT_CELTICS_FINAL_SCORE" } : { status: "NONE" },
    celticsClient: async () => completed,
    conversation: async call => ({ userMessage: call.input, aiResponse: "Synthetic answer.", completionTimestamp: "2026-12-14T12:00:00.000Z" }),
  });
  try {
    await voice.startCommand("Describe my rover");
    await voice.startCommand("draft celtics");
    assert.equal(voice.celticsSignals.length, 1);
    assert.ok(voice.celticsSignals[0]);
    assert.deepEqual(voice.executed, []);
    assert.equal(voice.spoken.length, 1);
    assert.match(voice.spoken[0]!, /No draft was created/);
    assert.ok(voice.logs.some(entry => entry[0] === "[celtics-client]"));
    await voice.startCommand("What about its purpose?");
    assert.equal(voice.conversations.at(-1)?.memorySubjectRequest, null);
    assert.deepEqual(voice.errors, []);
  } finally { await voice.shutdown(); }
});

test("Celtics voice interruption aborts ownership and suppresses a stale result", async () => {
  const pending = deferred<CelticsDraftClientOutcome>();
  const voice = await voiceHarness({
    classify: async input => ({ status: "COMMAND", command: input === "draft celtics" ? "DRAFT_CELTICS_FINAL_SCORE" : "GET_TIME" }),
    celticsClient: async () => pending.promise,
  });
  try {
    await voice.startCommand("draft celtics");
    await voice.checkWake("Jarvis, what time is it?");
    assert.equal(voice.celticsSignals[0]?.aborted, true);
    await voice.finishCommand("what time is it?");
    pending.resolve(completed); await flushVoiceTasks();
    assert.deepEqual(voice.executed, ["GET_TIME"]);
    assert.deepEqual(voice.spoken, ["Synthetic time answer"]);
  } finally { pending.resolve(completed); await voice.shutdown(); }
});

test("Celtics voice reports busy and unavailable once while cancellation remains silent", async () => {
  const outcomes: CelticsDraftClientOutcome[] = [
    { status: "busy" }, { status: "unavailable" }, { status: "cancelled" },
    { status: "finished", run: { id: "12345678-1234-4234-8234-123456789abc", status: "cancelled" } },
  ];
  for (const outcome of outcomes) {
    const voice = await voiceHarness({
      classify: async () => ({ status: "COMMAND", command: "DRAFT_CELTICS_FINAL_SCORE" }),
      celticsClient: async () => outcome,
    });
    try {
      await voice.startCommand("draft celtics");
      const silent = outcome.status === "cancelled" || outcome.status === "finished";
      assert.equal(voice.spoken.length, silent ? 0 : 1);
      assert.deepEqual(voice.executed, []);
      assert.deepEqual(voice.errors, []);
    } finally { await voice.shutdown(); }
  }
});
