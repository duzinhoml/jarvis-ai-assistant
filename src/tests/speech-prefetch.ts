import { test } from "node:test";
import assert from "node:assert/strict";
import { kokoroHarness, settleAudioTasks } from "./helpers/kokoro-harness.js";
import { deferred } from "./helpers/request-harness.js";

test("an alternate generator supplies both current and prefetched audio without Kokoro generation", async () => {
  const harness = kokoroHarness(["one", "two"]);
  const requested: string[] = [];
  let callbacks = 0;
  const pending = harness.playGeneratedSpeech("synthetic", async text => {
    requested.push(text);
    return `${text}-alternate.wav`;
  }, () => { callbacks++; });
  await settleAudioTasks();
  assert.deepEqual(requested, ["one", "two"]);
  assert.deepEqual(harness.generations, []);
  assert.equal(harness.playbacks[0]?.path, "/synthetic/one-alternate.wav");
  harness.playbacks[0]!.finish();
  await settleAudioTasks();
  assert.equal(harness.playbacks[1]?.path, "/synthetic/two-alternate.wav");
  harness.playbacks[1]!.finish();
  assert.equal(await pending, true);
  assert.equal(callbacks, 2);
  assert.deepEqual(harness.deleted, ["one-alternate.wav", "two-alternate.wav"]);
});

test("alternate-generator look-ahead is cleaned after interruption without waiting for it", async () => {
  const harness = kokoroHarness(["one", "two"]);
  const future = deferred<string>();
  const pending = harness.playGeneratedSpeech("synthetic", async text => {
    return text === "one" ? "one-alternate.wav" : future.promise;
  });
  await settleAudioTasks();
  harness.stopKokoroPlayback();
  assert.equal(await pending, false);
  assert.deepEqual(harness.deleted, ["one-alternate.wav"]);
  future.resolve("unused-alternate.wav");
  await settleAudioTasks();
  assert.deepEqual(harness.deleted, ["one-alternate.wav", "unused-alternate.wav"]);
  assert.equal(harness.playbacks.length, 1);
  assert.deepEqual(harness.generations, []);
});

test("alternate-generator errors propagate without calling the Kokoro worker", async () => {
  const harness = kokoroHarness(["one"]);
  await assert.rejects(
    harness.playGeneratedSpeech("synthetic", async () => { throw new Error("Synthetic provider failure"); }),
    /Synthetic provider failure/,
  );
  assert.deepEqual(harness.generations, []);
  assert.deepEqual(harness.playbacks, []);
  assert.deepEqual(harness.deleted, []);
});

test("prepares one chunk ahead during playback without duplicate generation or reordered audio", async () => {
  const harness = kokoroHarness(["one", "two", "three"]);
  const pending = harness.kokoroSpeech("synthetic text");
  await settleAudioTasks();
  assert.deepEqual(harness.generations.map(request => request.text), ["one"]);
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  await settleAudioTasks();
  assert.deepEqual(harness.events.filter(event => event.startsWith("generate:")), ["generate:one", "generate:two"]);
  assert.equal(harness.playbacks[0]?.path, "/synthetic/one.wav");

  harness.generated(1, "two.wav");
  await settleAudioTasks();
  assert.equal(harness.generations.length, 2, "third chunk must not start while first is playing");
  assert.equal(harness.playbacks.length, 1);
  harness.playbacks[0]!.finish();
  await settleAudioTasks();
  assert.equal(harness.generations.length, 3);
  assert.equal(harness.playbacks[1]?.path, "/synthetic/two.wav");

  harness.generated(2, "three.wav");
  harness.playbacks[1]!.finish();
  await settleAudioTasks();
  assert.equal(harness.playbacks[2]?.path, "/synthetic/three.wav");
  harness.playbacks[2]!.finish();
  assert.equal(await pending, true);
  assert.deepEqual(harness.deleted, ["one.wav", "two.wav", "three.wav"]);
  assert.deepEqual(harness.errors, []);
});

test("interruption during first generation deletes its output without playback or look-ahead", async () => {
  const harness = kokoroHarness(["one", "two"]);
  let callbacks = 0;
  const pending = harness.kokoroSpeech("synthetic", () => { callbacks++; });
  await settleAudioTasks();
  harness.stopKokoroPlayback();
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  assert.equal(await pending, false);
  assert.equal(harness.generations.length, 1);
  assert.equal(harness.playbacks.length, 0);
  assert.equal(callbacks, 0);
  assert.deepEqual(harness.deleted, ["one.wav"]);
});

test("interruption returns before look-ahead finishes and deletes its later output", async () => {
  const harness = kokoroHarness(["one", "two", "three"]);
  const pending = harness.kokoroSpeech("synthetic");
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  await settleAudioTasks();
  harness.stopKokoroPlayback();
  assert.equal(await pending, false);
  assert.deepEqual(harness.deleted, ["one.wav"]);
  harness.generated(1, "unused-two.wav");
  await settleAudioTasks();
  assert.deepEqual(harness.deleted, ["one.wav", "unused-two.wav"]);
  assert.equal(harness.generations.length, 2);
  assert.equal(harness.playbacks.length, 1);
});

test("an already-ready prefetched file is deleted when playback is interrupted", async () => {
  const harness = kokoroHarness(["one", "two"]);
  const pending = harness.kokoroSpeech("synthetic");
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  await settleAudioTasks();
  harness.generated(1, "unused-two.wav");
  await settleAudioTasks();
  harness.stopKokoroPlayback();
  assert.equal(await pending, false);
  await settleAudioTasks();
  assert.deepEqual(harness.deleted, ["one.wav", "unused-two.wav"]);
  assert.equal(harness.playbacks.length, 1);
});

test("playback failure cleans the current file and any subsequently completed look-ahead", async () => {
  const harness = kokoroHarness(["one", "two"]);
  const pending = harness.kokoroSpeech("synthetic");
  const failed = assert.rejects(pending, /Synthetic playback failure/);
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  await settleAudioTasks();
  harness.playbacks[0]!.fail();
  await failed;
  harness.generated(1, "unused-two.wav");
  await settleAudioTasks();
  assert.deepEqual(harness.deleted, ["one.wav", "unused-two.wav"]);
});

test("prefetch synthesis failures stay handled until that chunk is consumed", async () => {
  const harness = kokoroHarness(["one", "two", "three"]);
  const pending = harness.kokoroSpeech("synthetic");
  const failed = assert.rejects(pending, /Synthetic synthesis failure/);
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  await settleAudioTasks();
  harness.generationFailed(1);
  await settleAudioTasks();
  assert.equal(harness.playbacks.length, 1);
  harness.playbacks[0]!.finish();
  await failed;
  assert.equal(harness.generations.length, 2);
  assert.deepEqual(harness.deleted, ["one.wav"]);
});

test("old look-ahead cleanup cannot delete or play a newer speech session's files", async () => {
  const harness = kokoroHarness(["one", "two"]);
  const old = harness.kokoroSpeech("old");
  await settleAudioTasks();
  harness.generated(0, "old-one.wav");
  await settleAudioTasks();
  harness.stopKokoroPlayback();
  assert.equal(await old, false);

  const current = harness.kokoroSpeech("new");
  await settleAudioTasks();
  harness.generated(2, "new-one.wav");
  await settleAudioTasks();
  harness.generated(1, "old-unused-two.wav");
  await settleAudioTasks();
  assert.equal(harness.deleted.includes("new-one.wav"), false);
  assert.equal(harness.playbacks.some(playback => playback.path.includes("old-unused")), false);
  harness.generated(3, "new-two.wav");
  harness.playbacks[1]!.finish();
  await settleAudioTasks();
  harness.playbacks[2]!.finish();
  assert.equal(await current, true);
  assert.deepEqual([...harness.deleted].sort(), ["new-one.wav", "new-two.wav", "old-one.wav", "old-unused-two.wav"].sort());
});

test("afplay retains ordered playback and invokes the observer before each playback request", async () => {
  const harness = kokoroHarness(["one", "two"], "afplay");
  const pending = harness.kokoroSpeech("synthetic", () => harness.events.push("observer"));
  await settleAudioTasks();
  harness.generated(0, "one.wav");
  await settleAudioTasks();
  assert.deepEqual(harness.events.filter(event => !event.startsWith("generate:")).slice(-2), ["observer", "play:one.wav"]);
  harness.generated(1, "two.wav");
  harness.playbacks[0]!.finish();
  await settleAudioTasks();
  assert.deepEqual(harness.events.filter(event => !event.startsWith("generate:")).slice(-2), ["observer", "play:two.wav"]);
  harness.playbacks[1]!.finish();
  assert.equal(await pending, true);
  assert.deepEqual(harness.deleted, ["one.wav", "two.wav"]);
});

test("empty speech requests do not synthesize or report playback", async () => {
  const harness = kokoroHarness([]);
  let callbacks = 0;
  assert.equal(await harness.kokoroSpeech("", () => { callbacks++; }), true);
  assert.equal(callbacks, 0);
  assert.deepEqual(harness.generations, []);
});

test("streamed speech plays the first sentence while the next sentence is still pending", async () => {
  const harness = kokoroHarness([]);
  const next = deferred<void>();
  let closed = false;
  async function* sentences() {
    try {
      yield "first";
      await next.promise;
      yield "second";
    } finally { closed = true; }
  }
  const requested: string[] = [];
  const pending = harness.playGeneratedSpeech(sentences(), async text => {
    requested.push(text);
    return `${text}.wav`;
  });
  await settleAudioTasks();
  assert.deepEqual(requested, ["first"]);
  assert.equal(harness.playbacks[0]?.path, "/synthetic/first.wav");
  next.resolve();
  await settleAudioTasks();
  assert.deepEqual(requested, ["first", "second"]);
  assert.equal(harness.playbacks.length, 1);
  harness.playbacks[0]!.finish();
  await settleAudioTasks();
  assert.equal(harness.playbacks[1]?.path, "/synthetic/second.wav");
  harness.playbacks[1]!.finish();
  assert.equal(await pending, true);
  assert.equal(closed, true);
  assert.deepEqual(harness.deleted, ["first.wav", "second.wav"]);
});

test("interrupting a pending text pull does not wait or synthesize its late sentence", async () => {
  const harness = kokoroHarness([]);
  const next = deferred<void>();
  let closed = false;
  async function* sentences() {
    try {
      yield "first";
      await next.promise;
      yield "obsolete";
    } finally { closed = true; }
  }
  const requested: string[] = [];
  const pending = harness.playGeneratedSpeech(sentences(), async text => {
    requested.push(text);
    return `${text}.wav`;
  });
  await settleAudioTasks();
  harness.stopKokoroPlayback();
  assert.equal(await pending, false);
  next.resolve();
  await settleAudioTasks();
  assert.deepEqual(requested, ["first"]);
  assert.equal(closed, true);
  assert.equal(harness.playbacks.length, 1);
  assert.deepEqual(harness.deleted, ["first.wav"]);
});

test("stream input failure propagates after the current playback and cleans its file", async () => {
  const harness = kokoroHarness([]);
  async function* sentences() {
    yield "first";
    throw new Error("Synthetic text stream failure");
  }
  const pending = harness.playGeneratedSpeech(sentences(), async () => "first.wav");
  const failed = assert.rejects(pending, /Synthetic text stream failure/);
  await settleAudioTasks();
  assert.equal(harness.playbacks.length, 1);
  harness.playbacks[0]!.finish();
  await failed;
  assert.deepEqual(harness.deleted, ["first.wav"]);
});
