import { test } from "node:test";
import assert from "node:assert/strict";
import { speechHarness } from "./helpers/speech-harness.js";

test("streaming speech preserves runner results and forwards playback notifications", async () => {
  for (const result of [true, false]) {
    async function* input() { yield "Synthetic sentence."; }
    const harness = speechHarness({ streamResult: result });
    let notifications = 0;
    assert.equal(await harness.speakStream(input(), () => { notifications++; }), result);
    assert.equal(notifications, 1);
    assert.deepEqual(harness.chunks.primary, ["Synthetic sentence."]);
    assert.deepEqual(harness.chunks.local, []);
    assert.deepEqual(harness.errors, []);
  }
});

test("streaming fallback retries the same sentence and keeps subsequent chunks local", async () => {
  async function* input() { yield "First."; yield "Second."; }
  const harness = speechHarness({ generatePrimary: async () => { throw new Error("Synthetic provider failure"); } });
  assert.equal(await harness.speakStream(input()), true);
  assert.deepEqual(harness.chunks.primary, ["First."]);
  assert.deepEqual(harness.chunks.local, ["First.", "Second."]);
  assert.deepEqual(harness.chunks.played, ["local.wav", "local.wav"]);
  assert.equal(harness.warnings.length, 1);
  assert.deepEqual(harness.errors, []);
});

test("streaming failure after playback never switches providers or replays spoken text", async () => {
  async function* input() { yield "First."; yield "Second."; }
  const harness = speechHarness({ generatePrimary: async text => {
    if (text === "Second.") throw new Error("Synthetic late failure");
    return "first.wav";
  } });
  assert.equal(await harness.speakStream(input()), false);
  assert.deepEqual(harness.chunks.local, []);
  assert.deepEqual(harness.chunks.played, ["first.wav"]);
  assert.deepEqual(harness.errors, [["Streaming speech failed. The response will not be replayed."]]);
});

test("streaming local synthesis failure stops without a say replay", async () => {
  async function* input() { yield "First."; }
  const harness = speechHarness({
    generatePrimary: async () => { throw new Error("Synthetic primary failure"); },
    generateLocal: async () => { throw new Error("Synthetic local failure"); },
  });
  assert.equal(await harness.speakStream(input()), false);
  assert.equal(harness.calls.say, 0);
  assert.deepEqual(harness.chunks.played, []);
  assert.deepEqual(harness.errors, [["Streaming speech failed. The response will not be replayed."]]);
});

test("successful ElevenLabs speech reports playback without running local providers", async () => {
  const harness = speechHarness({ elevenLabs: async notify => { notify?.(); return true; } });
  let notifications = 0;
  assert.equal(await harness.speak("Synthetic", () => { notifications++; }), true);
  assert.deepEqual(harness.calls, { elevenLabs: 1, kokoro: 0, say: 0 });
  assert.equal(notifications, 1);
  assert.deepEqual(harness.warnings, []);
  assert.deepEqual(harness.errors, []);
});

test("ElevenLabs failure before playback falls through once to Kokoro", async () => {
  const harness = speechHarness();
  assert.equal(await harness.speak("Synthetic"), true);
  assert.deepEqual(harness.calls, { elevenLabs: 1, kokoro: 1, say: 0 });
  assert.deepEqual(harness.warnings, [["ElevenLabs speech is unavailable before playback. Using local Kokoro fallback."]]);
  assert.deepEqual(harness.errors, []);
});

test("ElevenLabs interruption returns false without local fallback or warnings", async () => {
  const harness = speechHarness({ elevenLabs: async () => false });
  assert.equal(await harness.speak("Synthetic"), false);
  assert.deepEqual(harness.calls, { elevenLabs: 1, kokoro: 0, say: 0 });
  assert.deepEqual(harness.warnings, []);
  assert.deepEqual(harness.errors, []);
});

test("ElevenLabs failure after playback never replays the answer through another provider", async () => {
  const harness = speechHarness({ elevenLabs: async notify => {
    notify?.();
    throw new Error("Synthetic late primary failure");
  } });
  assert.equal(await harness.speak("Synthetic"), false);
  assert.deepEqual(harness.calls, { elevenLabs: 1, kokoro: 0, say: 0 });
  assert.deepEqual(harness.warnings, [["Speech failed after playback was requested. The response will not be replayed."]]);
  assert.deepEqual(harness.errors, []);
});

test("speech observer reaches the caller for successful Kokoro chunks", async () => {
  const harness = speechHarness({ kokoro: async notify => {
    notify?.();
    notify?.();
    return true;
  } });
  let notifications = 0;
  assert.equal(await harness.speak("Synthetic", () => { notifications++; }), true);
  assert.equal(notifications, 2);
  assert.equal(harness.calls.say, 0);
});

test("Kokoro failure after a playback attempt does not replay the answer through say", async () => {
  const harness = speechHarness({ kokoro: async notify => {
    notify?.();
    throw new Error("Synthetic failure after speech started");
  } });
  assert.equal(await harness.speak("Synthetic"), false);
  assert.equal(harness.calls.say, 0);
  assert.ok(harness.warnings.some(args => args[0] === "Speech failed after playback was requested. The response will not be replayed."));
  assert.deepEqual(harness.errors, []);
});

test("Kokoro failure before playback can use say and report its playback attempt", async () => {
  const harness = speechHarness({ kokoro: async () => { throw new Error("Synthetic generation failure"); } });
  let notifications = 0;
  assert.equal(await harness.speak("Synthetic", () => { notifications++; }), true);
  assert.equal(harness.calls.say, 1);
  assert.equal(notifications, 1);
});

test("an interrupted Kokoro result ends quietly without fallback speech", async () => {
  const harness = speechHarness({ kokoro: async () => false });
  assert.equal(await harness.speak("Synthetic"), false);
  assert.equal(harness.calls.say, 0);
  assert.deepEqual(harness.errors, []);
});

test("SIGINT speech interruption does not trigger say", async () => {
  const harness = speechHarness({ kokoro: async () => {
    throw Object.assign(new Error("Synthetic interruption"), { signal: "SIGINT" });
  } });
  assert.equal(await harness.speak("Synthetic"), false);
  assert.equal(harness.calls.say, 0);
  assert.deepEqual(harness.errors, []);
});

test("unavailable or shutting-down Kokoro workers retain quiet-stop behavior", async () => {
  for (const message of ["Kokoro worker is shutting down", "Kokoro worker is unavailable"]) {
    const harness = speechHarness({ kokoro: async () => { throw new Error(message); } });
    assert.equal(await harness.speak("Synthetic"), false);
    assert.equal(harness.calls.say, 0);
    assert.deepEqual(harness.errors, []);
  }
});
