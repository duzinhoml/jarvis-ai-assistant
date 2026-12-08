import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceHarness } from "./helpers/voice-harness.js";
import { requestHarness } from "./helpers/request-harness.js";

type Timing = { requestId: number; stage: string; durationMs: number };
function timings(logs: unknown[][], stage: string): Timing[] {
  return logs
    .filter(args => args[0] === "[latency]")
    .map(args => args[1] as Timing)
    .filter(event => event.stage === stage);
}

test("observed-voice timings include endpoint waiting and report playback once", async () => {
  const harness = await voiceHarness();
  try {
    await harness.checkWake("Jarvis");
    harness.feedVoice();
    harness.advanceTime(720);
    await harness.finishCommand("Explain memory", 24);
    assert.equal(timings(harness.logs, "last_observed_voice_to_processing")[0]?.durationMs, 720);
    const call = harness.conversations[0];
    assert.ok(call?.onPlaybackRequested);
    harness.advanceTime(200);
    call.onPlaybackRequested();
    harness.advanceTime(100);
    call.onPlaybackRequested();
    const events = timings(harness.logs, "last_observed_voice_to_first_playback_request");
    assert.equal(events.length, 1);
    assert.equal(events[0]?.durationMs, 920);
    assert.equal(timings(harness.logs, "processing_to_first_playback_request")[0]?.durationMs, 200);
  } finally { await harness.shutdown(); }
});

test("unknown observed speech time is omitted rather than estimated", async () => {
  const harness = await voiceHarness();
  try {
    await harness.startCommand("what time is it?");
    assert.equal(timings(harness.logs, "last_observed_voice_to_processing").length, 0);
    assert.equal(timings(harness.logs, "last_observed_voice_to_first_playback_request").length, 0);
  } finally { await harness.shutdown(); }
});

test("superseded requests cannot report observed-voice playback timings", async () => {
  const harness = await voiceHarness();
  try {
    await harness.checkWake("Jarvis");
    harness.feedVoice();
    harness.advanceTime(720);
    await harness.finishCommand("Explain memory", 24);
    const call = harness.conversations[0];
    assert.ok(call?.onPlaybackRequested);
    await harness.checkWake("Jarvis, stop");
    call.onPlaybackRequested();
    assert.equal(timings(harness.logs, "last_observed_voice_to_first_playback_request").length, 0);
    await harness.finishCommand("stop");
  } finally { await harness.shutdown(); }
});

test("conversation forwards the playback observer without changing the saved answer", async () => {
  const harness = requestHarness();
  const history: { role: "user" | "assistant" | "system"; content: string }[] = [];
  let notifications = 0;
  const result = await harness.processMessage(
    "Explain closures", history, () => true, () => true, [], undefined,
    () => { notifications++; },
  );
  assert.equal(notifications, 1);
  assert.equal(harness.calls.speech, 1);
  assert.equal(result?.aiResponse, "GET_TIME");
  assert.equal(history.length, 2);
});

test("controller reports only the first playback attempt and uses processing-relative time", async () => {
  const harness = await voiceHarness();
  try {
    await harness.startCommand("explain memory");
    const call = harness.conversations[0];
    assert.ok(call?.onPlaybackRequested);
    assert.equal(timings(harness.logs, "processing_to_first_playback_request").length, 0);

    harness.advanceTime(120);
    assert.equal(call.onSpeaking?.(), true);
    assert.equal(timings(harness.logs, "processing_to_first_speech_text")[0]?.durationMs, 120);

    harness.advanceTime(80);
    call.onPlaybackRequested();
    harness.advanceTime(250);
    call.onPlaybackRequested();
    const events = timings(harness.logs, "processing_to_first_playback_request");
    assert.equal(events.length, 1);
    assert.equal(events[0]?.durationMs, 200);
    assert.equal(events[0]?.requestId, timings(harness.logs, "classification")[0]?.requestId);
    assert.deepEqual(Object.keys(events[0]!).sort(), ["durationMs", "requestId", "stage"]);
  } finally { await harness.shutdown(); }
});

test("a superseded command cannot emit a late first-playback timing", async () => {
  const harness = await voiceHarness();
  try {
    await harness.startCommand("explain memory");
    const call = harness.conversations[0];
    assert.ok(call?.onPlaybackRequested);
    await harness.checkWake("Jarvis, stop");
    call.onPlaybackRequested();
    assert.equal(timings(harness.logs, "processing_to_first_playback_request").length, 0);
    await harness.finishCommand("stop");
  } finally { await harness.shutdown(); }
});

test("shutdown suppresses late playback timings", async () => {
  const harness = await voiceHarness();
  await harness.startCommand("explain memory");
  const call = harness.conversations[0];
  assert.ok(call?.onPlaybackRequested);
  await harness.shutdown();
  call.onPlaybackRequested();
  assert.equal(timings(harness.logs, "processing_to_first_playback_request").length, 0);
});

test("normal local-command speech reports playback without a conversational readiness event", async () => {
  const harness = await voiceHarness();
  try {
    await harness.startCommand("what time is it?");
    assert.equal(timings(harness.logs, "processing_to_first_playback_request").length, 1);
    assert.equal(timings(harness.logs, "processing_to_first_speech_text").length, 0);
    assert.deepEqual(harness.spoken, ["Synthetic time answer"]);
    assert.deepEqual(harness.errors, []);
  } finally { await harness.shutdown(); }
});
