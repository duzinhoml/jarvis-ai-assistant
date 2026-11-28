import { test } from "node:test";
import assert from "node:assert/strict";
import { createStreamAcknowledgmentTracker } from "../audio/nativeStream.js";
import type { NativePlaybackEvent } from "../audio/microphone.js";

test("matching acknowledgment resolves its waiter and permits reuse of the ID", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const ready = tracker.waitFor(1, "streamReady");
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), true);
  assert.deepEqual(await ready, { type: "streamReady", id: 1, maxChunkBytes: 4096 });
  const accepted = tracker.waitFor(1, "streamChunkAccepted");
  assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 1 }), true);
  assert.deepEqual(await accepted, { type: "streamChunkAccepted", id: 1 });
});

test("unrelated IDs and unexpected event types leave the waiter intact", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const pending = tracker.waitFor(1, "streamChunkAccepted");
  assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 2 }), false);
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), false);
  assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 1 }), true);
  await pending;
  assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 1 }), false);
});

test("duplicate registration rejects only the new promise", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const original = tracker.waitFor(1, "streamReady");
  await assert.rejects(tracker.waitFor(1, "streamChunkAccepted"), {
    message: "A native stream acknowledgment is already pending for this ID.",
  });
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), true);
  await original;
});

test("acknowledgment timeout rejects and removes the registration", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const tracker = createStreamAcknowledgmentTracker();
  const pending = tracker.waitFor(1, "streamReady");
  const rejection = assert.rejects(pending, { message: "Native stream acknowledgment timed out." });
  context.mock.timers.tick(5000);
  await rejection;
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), false);
  const next = tracker.waitFor(1, "streamReady");
  tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 });
  await next;
  context.mock.timers.tick(5000);
});

test("explicit failure rejects only the matching waiter and permits ID reuse", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const first = tracker.waitFor(1, "streamReady");
  const second = tracker.waitFor(2, "streamReady");
  const error = new Error("Synthetic command pipe failure");
  const rejected = assert.rejects(first, candidate => candidate === error);
  assert.equal(tracker.fail(99, error), false);
  assert.equal(tracker.fail(1, error), true);
  await rejected;
  assert.equal(tracker.fail(1, error), false);
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 2, maxChunkBytes: 4096 }), true);
  await second;
  const replacement = tracker.waitFor(1, "streamChunkAccepted");
  tracker.handleEvent({ type: "streamChunkAccepted", id: 1 });
  await replacement;
});

test("explicit failure clears its old timeout without disturbing a replacement waiter", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const tracker = createStreamAcknowledgmentTracker();
  const first = tracker.waitFor(1, "streamReady");
  const rejected = assert.rejects(first, /Synthetic interruption/);
  context.mock.timers.tick(2500);
  tracker.fail(1, new Error("Synthetic interruption"));
  await rejected;
  const replacement = tracker.waitFor(1, "streamChunkAccepted");
  context.mock.timers.tick(2500);
  assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 1 }), true);
  await replacement;
});

test("failAll rejects every waiter, clears their timers, and leaves the tracker reusable", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const tracker = createStreamAcknowledgmentTracker();
  const error = new Error("Synthetic native process exit");
  const rejections = [1, 2, 3].map(id =>
    assert.rejects(tracker.waitFor(id, "streamReady"), candidate => candidate === error),
  );
  context.mock.timers.tick(2500);
  tracker.failAll(error);
  await Promise.all(rejections);
  tracker.failAll(error);
  const replacement = tracker.waitFor(1, "streamChunkAccepted");
  context.mock.timers.tick(2500);
  assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 1 }), true);
  await replacement;
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 2, maxChunkBytes: 4096 }), false);
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 3, maxChunkBytes: 4096 }), false);
});

for (const event of [
  { type: "playbackError", id: 1, message: "Synthetic native failure" },
  { type: "playbackStopped", id: 1 },
  { type: "playbackFinished", id: 1 },
] satisfies NativePlaybackEvent[]) {
  test(`${event.type} immediately rejects its acknowledgment waiter`, async () => {
    const tracker = createStreamAcknowledgmentTracker();
    const pending = tracker.waitFor(1, "streamChunkAccepted");
    const rejection = assert.rejects(pending, {
      message: event.type === "playbackError"
        ? event.message
        : "Native playback ended before the expected stream acknowledgment.",
    });
    assert.equal(tracker.handleEvent(event), true);
    await rejection;
    assert.equal(tracker.handleEvent(event), false);
    const next = tracker.waitFor(1, "streamReady");
    assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), true);
    await next;
  });
}

test("sendAndWait registers before sending and captures an immediate acknowledgment", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const result = await tracker.sendAndWait(1, "streamReady", async () => {
    assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), true);
  });
  assert.deepEqual(result, { type: "streamReady", id: 1, maxChunkBytes: 4096 });
});

test("sendAndWait rejects duplicates without sending or disturbing the original waiter", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const original = tracker.waitFor(1, "streamReady");
  let sent = false;
  await assert.rejects(tracker.sendAndWait(1, "streamChunkAccepted", async () => { sent = true; }),
    /already pending/);
  assert.equal(sent, false);
  tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 });
  await original;
});

test("synchronous and asynchronous send failures reject promptly and clean the waiter", async () => {
  for (const send of [
    () => { throw new Error("Synthetic synchronous send failure"); },
    async () => { throw new Error("Synthetic asynchronous send failure"); },
  ]) {
    const tracker = createStreamAcknowledgmentTracker();
    await assert.rejects(tracker.sendAndWait(1, "streamReady", send), /Synthetic .* send failure/);
    assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), false);
    const replacement = tracker.waitFor(1, "streamChunkAccepted");
    tracker.handleEvent({ type: "streamChunkAccepted", id: 1 });
    await replacement;
  }
});

test("sendAndWait requires successful sending even if acknowledgment arrives first", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  await assert.rejects(tracker.sendAndWait(1, "streamReady", async () => {
    tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 });
    throw new Error("Synthetic late pipe failure");
  }), /Synthetic late pipe failure/);
});

test("sendAndWait propagates acknowledgment timeouts", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const tracker = createStreamAcknowledgmentTracker();
  const rejected = assert.rejects(tracker.sendAndWait(1, "streamReady", async () => {}),
    /Native stream acknowledgment timed out/);
  context.mock.timers.tick(5000);
  await rejected;
});

test("pre-aborted sendAndWait does not send or register a waiter", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const controller = new AbortController();
  controller.abort();
  let sent = false;
  await assert.rejects(tracker.sendAndWait(1, "streamReady", async () => {
    sent = true;
  }, controller.signal), { name: "AbortError", message: "Native audio streaming was cancelled." });
  assert.equal(sent, false);
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), false);
});

test("abort during an acknowledgment wait rejects promptly and removes the waiter", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const controller = new AbortController();
  let sent!: () => void;
  const started = new Promise<void>(resolve => { sent = resolve; });
  const pending = tracker.sendAndWait(1, "streamReady", async () => { sent(); }, controller.signal);
  const rejected = assert.rejects(pending, { name: "AbortError", message: "Native audio streaming was cancelled." });
  await started;
  controller.abort();
  await rejected;
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), false);
});

test("abort before the send microtask prevents the command from being sent", async () => {
  const tracker = createStreamAcknowledgmentTracker();
  const controller = new AbortController();
  let sent = false;
  const pending = tracker.sendAndWait(1, "streamReady", async () => { sent = true; }, controller.signal);
  const rejected = assert.rejects(pending, { name: "AbortError" });
  controller.abort();
  await rejected;
  assert.equal(sent, false);
  assert.equal(tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 }), false);
});

test("settled operations remove abort listeners without affecting a replacement waiter", async context => {
  for (const shouldFail of [false, true]) {
    const tracker = createStreamAcknowledgmentTracker();
    const controller = new AbortController();
    const removed = context.mock.method(controller.signal, "removeEventListener");
    const operation = tracker.sendAndWait(1, "streamReady", async () => {
      if (shouldFail) throw new Error("Synthetic send failure");
      tracker.handleEvent({ type: "streamReady", id: 1, maxChunkBytes: 4096 });
    }, controller.signal);
    if (shouldFail) await assert.rejects(operation, /Synthetic send failure/);
    else await operation;
    assert.equal(removed.mock.callCount(), 1);
    assert.equal(removed.mock.calls[0]?.arguments[0], "abort");
    const replacement = tracker.waitFor(1, "streamChunkAccepted");
    controller.abort();
    assert.equal(tracker.handleEvent({ type: "streamChunkAccepted", id: 1 }), true);
    await replacement;
  }
});
