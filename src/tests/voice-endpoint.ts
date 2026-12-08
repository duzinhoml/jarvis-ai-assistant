import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceHarness } from "./helpers/voice-harness.js";

test("command endpoint waits for 24 silent 30-ms frames", async () => {
  const voice = await voiceHarness();
  try {
    await voice.checkWake("Jarvis, what time is it?");
    await voice.finishCommand("what time is it?", 23);
    assert.equal(voice.classifications.length, 0);
    await voice.feedSilence(1);
    assert.equal(voice.classifications.length, 1);
    assert.deepEqual(voice.executed, ["GET_TIME"]);
    assert.deepEqual(voice.errors, []);
  } finally { await voice.shutdown(); }
});
