import { test } from "node:test";
import assert from "node:assert/strict";
import { speechHarness } from "./helpers/speech-harness.js";

async function* sentences() { yield "First."; yield "Second."; }

test("native-capable speech routes through PCM with the signal and observer", async () => {
  const harness = speechHarness({ nativePCM: true });
  const controller = new AbortController();
  let reports = 0;
  assert.equal(await harness.speakStream(sentences(), () => { reports++; }, controller.signal), true);
  assert.equal(harness.pcm.calls, 1);
  assert.deepEqual(harness.pcm.requested, ["First.", "Second."]);
  assert.ok(harness.pcm.signals.every(signal => signal === controller.signal));
  assert.equal(reports, 1);
  assert.deepEqual(harness.chunks.primary, []);
  assert.deepEqual(harness.chunks.local, []);
  assert.deepEqual(harness.errors, []);
});

test("PCM failure before playback replays consumed text and continues through Kokoro once", async () => {
  const read: string[] = [];
  let closed = false;
  async function* source() {
    try {
      read.push("First."); yield "First.";
      read.push("Second."); yield "Second.";
    } finally { closed = true; }
  }
  const harness = speechHarness({ nativePCM: true, streamAudio: async function* () {
    throw new Error("Synthetic streaming provider failure");
  } });
  assert.equal(await harness.speakStream(source()), true);
  assert.deepEqual(harness.pcm.requested, ["First."]);
  assert.deepEqual(harness.chunks.local, ["First.", "Second."]);
  assert.deepEqual(read, ["First.", "Second."]);
  assert.equal(closed, true);
  assert.deepEqual(harness.chunks.primary, []);
  assert.deepEqual(harness.warnings, [["ElevenLabs audio streaming is unavailable before playback. Using local Kokoro fallback."]]);
});

test("PCM failure after the first packet does not replay through any fallback", async () => {
  let closed = false;
  async function* source() {
    try { yield "First."; yield "Second."; }
    finally { closed = true; }
  }
  const harness = speechHarness({ nativePCM: true, streamAudio: async function* () {
    yield Uint8Array.of(1, 0);
    throw new Error("Synthetic late streaming failure");
  } });
  assert.equal(await harness.speakStream(source()), false);
  assert.deepEqual(harness.chunks.local, []);
  assert.deepEqual(harness.chunks.primary, []);
  assert.deepEqual(harness.pcm.requested, ["First."]);
  assert.deepEqual(harness.errors, [["Streaming speech failed. The response will not be replayed."]]);
  assert.equal(closed, true);
});

test("cancelled PCM synthesis never triggers fallback or an error log", async () => {
  const controller = new AbortController();
  const harness = speechHarness({ nativePCM: true, streamAudio: async function* () {
    controller.abort();
    throw new DOMException("Synthetic cancellation", "AbortError");
  } });
  assert.equal(await harness.speakStream(sentences(), undefined, controller.signal), false);
  assert.deepEqual(harness.chunks.local, []);
  assert.deepEqual(harness.warnings, []);
  assert.deepEqual(harness.errors, []);
});

test("a false PCM playback result is preserved without retry", async () => {
  const harness = speechHarness({ nativePCM: true, pcmResult: false });
  assert.equal(await harness.speakStream(sentences()), false);
  assert.deepEqual(harness.chunks.local, []);
  assert.deepEqual(harness.chunks.primary, []);
});

test("file-only backends retain WAV generation", async () => {
  const harness = speechHarness();
  assert.equal(await harness.speakStream(sentences()), true);
  assert.equal(harness.pcm.calls, 0);
  assert.deepEqual(harness.chunks.primary, ["First.", "Second."]);
});
