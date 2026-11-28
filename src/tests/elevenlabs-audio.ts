import { test } from "node:test";
import assert from "node:assert/strict";
import { elevenLabsHarness } from "./helpers/elevenlabs-harness.js";
import { deferred, waitForAbort } from "./helpers/request-harness.js";

const failure = "ElevenLabs speech generation failed. Check provider access, voice configuration, or audio output.";

test("ElevenLabs speech routes generated WAV audio and its observer through shared playback", async () => {
  const harness = elevenLabsHarness();
  let notifications = 0;
  assert.equal(await harness.elevenLabsSpeech("Synthetic sample", () => { notifications++; }), true);
  const playback = harness.playbackRequests[0];
  assert.ok(playback);
  assert.equal(playback.text, "Synthetic sample");
  assert.equal(harness.requests[0]?.body.text, "Synthetic sample");
  assert.equal(harness.files.get(playback.output)?.readUInt32LE(24), 24000);
  assert.equal(notifications, 1);
  assert.deepEqual(harness.deleted, []);
});

test("ElevenLabs generator joins PCM across network boundaries and returns a valid 24 kHz WAV", async () => {
  const harness = elevenLabsHarness({ chunks: [new Uint8Array(), new Uint8Array([1]), new Uint8Array([0, 2, 0])] });
  assert.equal(harness.clientsCreated(), 0, "client creation must be lazy");
  const path = await harness.generateElevenLabsAudio("Synthetic sample");
  const wav = harness.files.get(path);
  assert.ok(wav);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(28), 48000);
  assert.equal(wav.readUInt32LE(40), 4);
  assert.deepEqual(wav.subarray(44), Buffer.from([1, 0, 2, 0]));
  assert.equal(harness.streamClosed(), true);
  assert.deepEqual(harness.deleted, [], "successful output belongs to the playback runner");
});

test("ElevenLabs generator uses the selected model, raw PCM, and bounded no-retry request", async () => {
  const harness = elevenLabsHarness();
  await harness.generateElevenLabsAudio("Synthetic sample");
  const request = harness.requests[0];
  assert.ok(request);
  assert.equal(request.body.text, "Synthetic sample");
  assert.equal(request.body.modelId, "eleven_v4");
  assert.equal(request.body.outputFormat, "pcm_24000");
  assert.equal(request.options.timeoutInSeconds, 30);
  assert.equal(request.options.maxRetries, 0);
  assert.equal(harness.timeouts[0]?.milliseconds, 30000);
  assert.equal(request.options.abortSignal, harness.timeouts[0]?.controller.signal);
});

test("separate generations return distinct owned temporary WAV paths", async () => {
  const harness = elevenLabsHarness();
  const first = await harness.generateElevenLabsAudio("First");
  const second = await harness.generateElevenLabsAudio("Second");
  assert.notEqual(first, second);
  assert.match(first, /^\/synthetic\/tmp\/jarvis-elevenlabs-.+\.wav$/);
  assert.equal(harness.files.size, 2);
});

test("missing configuration and blank voice IDs fail before constructing a provider client", async () => {
  for (const environment of [
    {},
    { ELEVENLABS_API_KEY: "synthetic-placeholder" },
    { ELEVENLABS_API_KEY: "synthetic-placeholder", ELEVENLABS_VOICE_ID: " \t " },
  ]) {
    const harness = elevenLabsHarness({ environment });
    await assert.rejects(harness.generateElevenLabsAudio("Synthetic"), { message: failure });
    assert.equal(harness.clientsCreated(), 0);
    assert.deepEqual(harness.writes, []);
  }
});

test("empty or incomplete 16-bit PCM cannot create a WAV file", async () => {
  for (const chunks of [[], [new Uint8Array()], [new Uint8Array([1, 2, 3])]]) {
    const harness = elevenLabsHarness({ chunks });
    await assert.rejects(harness.generateElevenLabsAudio("Synthetic"), { message: failure });
    assert.deepEqual(harness.writes, []);
    assert.deepEqual(harness.deleted, []);
  }
});

test("the 60-second PCM limit accepts its exact boundary and rejects oversized streams", async () => {
  const exact = elevenLabsHarness({ chunks: [new Uint8Array(2880000)] });
  const path = await exact.generateElevenLabsAudio("Synthetic");
  assert.equal(exact.files.get(path)?.length, 2880044);
  const over = elevenLabsHarness({ chunks: [new Uint8Array(2880000), new Uint8Array([1, 0])] });
  await assert.rejects(over.generateElevenLabsAudio("Synthetic"), { message: failure });
  assert.deepEqual(over.writes, []);
  assert.equal(over.streamClosed(), true);
});

test("provider failures expose only a fixed error and do not create files", async () => {
  const harness = elevenLabsHarness({ stream: async () => { throw new Error("synthetic provider internals"); } });
  await assert.rejects(harness.generateElevenLabsAudio("Synthetic"), { message: failure });
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.deleted, []);
  assert.deepEqual(harness.errors, []);
});

test("a failed write deletes the partial WAV before returning the fixed failure", async () => {
  const harness = elevenLabsHarness({ writeError: new Error("Synthetic partial write") });
  await assert.rejects(harness.generateElevenLabsAudio("Synthetic"), { message: failure });
  assert.equal(harness.writes.length, 1);
  assert.deepEqual(harness.deleted, harness.writes);
  assert.equal(harness.files.size, 0);
});

test("cleanup ignores a missing file but reports other failures with fixed text", async () => {
  for (const [cleanupError, warnings] of [
    [Object.assign(new Error("Synthetic missing file"), { code: "ENOENT" }), 0],
    [Object.assign(new Error("Synthetic disk error"), { code: "EIO" }), 1],
    [new Error("Synthetic uncoded cleanup failure"), 1],
  ] as const) {
    const harness = elevenLabsHarness({ writeError: new Error("Synthetic write failure"), cleanupError });
    await assert.rejects(harness.generateElevenLabsAudio("Synthetic"), { message: failure });
    assert.equal(harness.errors.length, warnings);
    if (warnings) assert.deepEqual(harness.errors, [["Failed to clean up an incomplete ElevenLabs WAV file."]]);
  }
});

test("reused network buffers are copied before the next streamed chunk arrives", async () => {
  const shared = new Uint8Array([1, 0]);
  const harness = elevenLabsHarness({ stream: async () => (async function* () {
    yield shared;
    shared[0] = 2;
    yield shared;
  })() });
  const path = await harness.generateElevenLabsAudio("Synthetic");
  assert.deepEqual(harness.files.get(path)?.subarray(44), Buffer.from([1, 0, 2, 0]));
});

test("request timeout fails without writing audio or exposing provider diagnostics", async () => {
  const started = deferred<void>();
  const harness = elevenLabsHarness({ stream: async signal => {
    started.resolve();
    return waitForAbort(signal);
  } });
  const rejected = assert.rejects(harness.generateElevenLabsAudio("Synthetic"), { message: failure });
  await started.promise;
  harness.timeouts[0]!.controller.abort();
  await rejected;
  assert.deepEqual(harness.writes, []);
  assert.deepEqual(harness.errors, []);
});
