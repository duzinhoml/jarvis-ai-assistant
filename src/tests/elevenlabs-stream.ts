import { test } from "node:test";
import assert from "node:assert/strict";
import { elevenLabsHarness } from "./helpers/elevenlabs-harness.js";

const failure = "ElevenLabs audio streaming failed. Check provider access, voice configuration, or audio output.";

test("ElevenLabs yields audio incrementally without generating a WAV", async () => {
  let reads = 0;
  let closed = false;
  const harness = elevenLabsHarness({ stream: async () => (async function* () {
    try {
      reads++; yield Uint8Array.of(1, 0);
      reads++; yield Uint8Array.of(2, 0);
    } finally { closed = true; }
  })() });
  const iterator = harness.streamElevenLabsAudio("Synthetic");
  assert.equal(harness.clientsCreated(), 0);
  const first = await iterator.next();
  assert.deepEqual(Array.from(first.value!), [1, 0]);
  assert.equal(reads, 1);
  assert.deepEqual(harness.writes, []);
  await iterator.return(undefined);
  assert.equal(closed, true);
  assert.equal(reads, 1);
  assert.equal(harness.requests[0]?.body.modelId, "eleven_v4");
  assert.equal(harness.requests[0]?.body.outputFormat, "pcm_24000");
});

test("pre-aborted ElevenLabs audio streaming never creates a client or request", async () => {
  const harness = elevenLabsHarness();
  const controller = new AbortController();
  controller.abort();
  const iterator = harness.streamElevenLabsAudio("Synthetic", controller.signal);
  assert.equal((await iterator.next()).done, true);
  assert.equal(harness.clientsCreated(), 0);
  assert.deepEqual(harness.requests, []);
});

test("caller cancellation reaches the request and prevents another network read", async () => {
  let reads = 0;
  let closed = false;
  const harness = elevenLabsHarness({ stream: async () => (async function* () {
    try {
      reads++; yield Uint8Array.of(1, 0);
      reads++; yield Uint8Array.of(2, 0);
    } finally { closed = true; }
  })() });
  const controller = new AbortController();
  const iterator = harness.streamElevenLabsAudio("Synthetic", controller.signal);
  await iterator.next();
  controller.abort();
  assert.equal(harness.requests[0]?.options.abortSignal.aborted, true);
  await assert.rejects(iterator.next(), { name: "AbortError" });
  assert.equal(reads, 1);
  assert.equal(closed, true);
});

test("stream timeout is checked even when it coincides with the final network read", async () => {
  const harness = elevenLabsHarness({ stream: async () => (async function* () {
    yield Uint8Array.of(1, 0);
    harness.timeouts[0]!.controller.abort(new DOMException("Synthetic timeout", "TimeoutError"));
  })() });
  const iterator = harness.streamElevenLabsAudio("Synthetic");
  await iterator.next();
  await assert.rejects(iterator.next(), { name: "TimeoutError" });
});

test("network chunks may split PCM samples and empty chunks are skipped", async () => {
  const harness = elevenLabsHarness({ chunks: [new Uint8Array(), Uint8Array.of(1), Uint8Array.of(0)] });
  const packets: Uint8Array[] = [];
  for await (const packet of harness.streamElevenLabsAudio("Synthetic")) packets.push(packet);
  assert.deepEqual(packets.map(packet => packet.byteLength), [1, 1]);
  assert.deepEqual(Buffer.concat(packets), Buffer.from([1, 0]));
  assert.deepEqual(harness.writes, []);
});

test("empty and incomplete final PCM are rejected", async () => {
  for (const chunks of [[], [new Uint8Array()], [Uint8Array.of(1)]]) {
    const harness = elevenLabsHarness({ chunks });
    await assert.rejects(async () => {
      for await (const _packet of harness.streamElevenLabsAudio("Synthetic")) { }
    }, { message: failure });
    assert.deepEqual(harness.writes, []);
  }
});

test("the audio limit is enforced before an oversized chunk can be yielded", async () => {
  const harness = elevenLabsHarness({ chunks: [new Uint8Array(2_880_002)] });
  const iterator = harness.streamElevenLabsAudio("Synthetic");
  await assert.rejects(iterator.next(), { message: failure });
  assert.equal(harness.streamClosed(), true);
  assert.deepEqual(harness.writes, []);
});

test("provider request and stream-read errors expose only the fixed failure", async () => {
  for (const stream of [
    async (): Promise<AsyncIterable<Uint8Array>> => { throw new Error("Synthetic private provider details"); },
    async () => (async function* (): AsyncGenerator<Uint8Array> { throw new Error("Synthetic private response details"); })(),
  ]) {
    const harness = elevenLabsHarness({ stream });
    await assert.rejects(harness.streamElevenLabsAudio("Synthetic").next(), { message: failure });
    assert.deepEqual(harness.errors, []);
    assert.deepEqual(harness.writes, []);
  }
});
