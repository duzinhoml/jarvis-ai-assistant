import { test } from "node:test";
import assert from "node:assert/strict";
import { kokoroHarness, settleAudioTasks } from "./helpers/kokoro-harness.js";
import { deferred, waitForAbort } from "./helpers/request-harness.js";

test("streamed speech joins sentence audio into one native stream and waits for playback", async () => {
  const harness = kokoroHarness(["first", "second"]);
  const finish = deferred<void>();
  const received: number[] = [];
  const generated: string[] = [];
  const signals: AbortSignal[] = [];
  let streamCalls = 0;
  let reported = 0;
  harness.configureNativePlayback({ play: async () => { assert.fail("Unexpected WAV playback"); }, stop: async () => {},
    stream: async (input, _signal, notify) => {
      streamCalls++;
      for await (const bytes of input) {
        if (received.length === 0) notify?.();
        received.push(...bytes);
      }
      await finish.promise;
    },
  });
  const pending = harness.playStreamedSpeech("Synthetic", async function* (text, signal) {
    generated.push(text); signals.push(signal);
    yield Uint8Array.of(text === "first" ? 1 : 2, 0);
  }, () => { reported++; });
  let completed = false;
  void pending.then(() => { completed = true; });
  await settleAudioTasks();
  assert.deepEqual(generated, ["first", "second"]);
  assert.deepEqual(received, [1, 0, 2, 0]);
  assert.equal(streamCalls, 1);
  assert.equal(reported, 1);
  assert.equal(completed, false);
  finish.resolve();
  assert.equal(await pending, true);
  assert.ok(signals.every(signal => signal.aborted));
  assert.deepEqual(harness.generations, []);
  assert.deepEqual(harness.deleted, []);
});

test("stopping streamed speech aborts the provider and returns false", async () => {
  const harness = kokoroHarness(["first", "second"]);
  const started = deferred<void>();
  let providerSignal: AbortSignal | undefined;
  let closed = false;
  harness.configureNativePlayback({ play: async () => {}, stop: async () => {},
    stream: async input => { for await (const _bytes of input) { } },
  });
  const pending = harness.playStreamedSpeech("Synthetic", async function* (_text, signal) {
    providerSignal = signal;
    try { started.resolve(); await waitForAbort(signal); }
    finally { closed = true; }
  });
  await started.promise;
  harness.stopKokoroPlayback();
  assert.equal(await pending, false);
  assert.equal(providerSignal?.aborted, true);
  assert.equal(closed, true);
});

test("caller cancellation reaches the provider without requiring a global speech stop", async () => {
  const harness = kokoroHarness(["first"]);
  const started = deferred<void>();
  const controller = new AbortController();
  harness.configureNativePlayback({ play: async () => {}, stop: async () => {},
    stream: async input => { for await (const _bytes of input) { } },
  });
  const pending = harness.playStreamedSpeech("Synthetic", async function* (_text, signal) {
    started.resolve(); await waitForAbort(signal);
  }, undefined, controller.signal);
  await started.promise;
  controller.abort();
  assert.equal(await pending, false);
});

test("pre-aborted streamed speech never contacts native playback or the audio provider", async () => {
  const harness = kokoroHarness(["first"], "afplay");
  const controller = new AbortController();
  controller.abort();
  assert.equal(await harness.playStreamedSpeech("Synthetic", async function* () {
    assert.fail("Unexpected provider request");
  }, undefined, controller.signal), false);
});

test("missing native PCM support fails before generating audio", async () => {
  const harness = kokoroHarness(["first"]);
  await assert.rejects(harness.playStreamedSpeech("Synthetic", async function* () {
    assert.fail("Unexpected provider request");
  }), /Native audio streaming is unavailable/);
});

test("provider errors propagate and the operation controller is cleaned up", async () => {
  const harness = kokoroHarness(["first"]);
  let providerSignal: AbortSignal | undefined;
  harness.configureNativePlayback({ play: async () => {}, stop: async () => {},
    stream: async input => { for await (const _bytes of input) { } },
  });
  await assert.rejects(harness.playStreamedSpeech("Synthetic", async function* (_text, signal) {
    providerSignal = signal;
    throw new Error("Synthetic streaming synthesis failure");
  }), /Synthetic streaming synthesis failure/);
  assert.equal(providerSignal?.aborted, true);
});

test("late old-stream cleanup cannot clear a newer operation's controller", async () => {
  const harness = kokoroHarness(["first"]);
  const oldStarted = deferred<void>();
  const newStarted = deferred<void>();
  const releaseOld = deferred<void>();
  let calls = 0;
  harness.configureNativePlayback({ play: async () => {}, stop: async () => {},
    stream: async input => {
      const old = calls++ === 0;
      try { for await (const _bytes of input) { } }
      finally { if (old) await releaseOld.promise; }
    },
  });
  const old = harness.playStreamedSpeech("Old", async function* (_text, signal) {
    oldStarted.resolve(); await waitForAbort(signal);
  });
  await oldStarted.promise;
  let newSignal: AbortSignal | undefined;
  const current = harness.playStreamedSpeech("New", async function* (_text, signal) {
    newSignal = signal; newStarted.resolve(); await waitForAbort(signal);
  });
  await newStarted.promise;
  releaseOld.resolve();
  assert.equal(await old, false);
  assert.equal(newSignal?.aborted, false);
  harness.stopKokoroPlayback();
  assert.equal(await current, false);
  assert.equal(newSignal?.aborted, true);
});
