import { test } from "node:test";
import assert from "node:assert/strict";
import { voiceHarness, flushVoiceTasks } from "./helpers/voice-harness.js";
import type { NativePlaybackCommand } from "../audio/microphone.js";

async function* pcm(bytes = Buffer.alloc(6000)) { yield bytes; }

test("shutdown during active native streaming does not report a normal stop as a failure", async () => {
  const harness = await voiceHarness({
    sendNative: async command => {
      if (command.type === "streamStart") harness.emitNative({ type: "streamReady", id: command.id, maxChunkBytes: 4096 });
      if (command.type === "streamChunk") harness.emitNative({ type: "streamChunkAccepted", id: command.id });
      // Shutdown may close the native process before a STOP acknowledgment arrives.
    },
    conversation: async call => {
      call.onSpeaking?.();
      await harness.nativePlayback()!.stream!(pcm(), call.signal, call.onPlaybackRequested);
      return null;
    },
  });
  try {
    await harness.startCommand("explain computers");
    await flushVoiceTasks();
    assert.equal(harness.conversations.length, 1);
    assert.ok(harness.nativeTimers.size > 0, "playback should still be active");
    await harness.shutdown();
    await flushVoiceTasks();
    assert.equal(harness.nativeChildKilled(), true);
    assert.equal(harness.nativeTimers.size, 0);
    assert.equal(harness.errors.some(args => args.includes("Failed to stop native audio streaming cleanly.")), false);
  } finally { await harness.shutdown(); }
});

test("native WAV completion is registered before a fast playback response", async () => {
  const harness = await voiceHarness({ sendNative: async command => {
    assert.equal(command.type, "play");
    harness.emitNative({ type: "playbackFinished", id: command.id });
  } });
  try {
    assert.ok(harness.nativePlayback());
    await harness.nativePlayback()!.play("/synthetic/answer.wav");
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("native streaming acknowledgments cannot finish a pending WAV playback", async () => {
  let id = 0;
  const harness = await voiceHarness({ sendNative: async command => { id = command.id; } });
  try {
    let finished = false;
    const pending = harness.nativePlayback()!.play("/synthetic/answer.wav").then(() => { finished = true; });
    harness.emitNative({ type: "streamReady", id, maxChunkBytes: 4096 });
    harness.emitNative({ type: "streamChunkAccepted", id });
    await flushVoiceTasks();
    assert.equal(finished, false);
    assert.equal(harness.nativeTimers.size, 1);
    harness.emitNative({ type: "playbackFinished", id });
    await pending;
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("native WAV command failure rejects completion and clears its timer", async () => {
  const harness = await voiceHarness({ sendNative: async () => { throw new Error("Synthetic command pipe failure"); } });
  try {
    await assert.rejects(harness.nativePlayback()!.play("/synthetic/answer.wav"), /Synthetic command pipe failure/);
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("native PCM sender waits for each acceptance, preserves bytes, and waits for final playback", async () => {
  const commands: NativePlaybackCommand[] = [];
  const bytes = Buffer.from(Array.from({ length: 6000 }, (_, index) => index % 256));
  const harness = await voiceHarness({ sendNative: async command => {
    commands.push(command);
    if (command.type === "streamStart") harness.emitNative({ type: "streamReady", id: command.id, maxChunkBytes: 4096 });
  } });
  try {
    let finished = false;
    const reportedAt: number[] = [];
    const pending = harness.nativePlayback()!.stream!(pcm(bytes), undefined, () => {
      reportedAt.push(commands.length);
    }).then(() => { finished = true; });
    await flushVoiceTasks();
    assert.deepEqual(commands.map(command => command.type), ["streamStart", "streamChunk"]);
    assert.deepEqual(reportedAt, [1], "report once after streamStart and before the first PCM command");
    const id = commands[0]!.id;
    harness.emitNative({ type: "streamChunkAccepted", id });
    await flushVoiceTasks();
    assert.deepEqual(commands.map(command => command.type), ["streamStart", "streamChunk", "streamChunk"]);
    harness.emitNative({ type: "streamChunkAccepted", id });
    await flushVoiceTasks();
    assert.equal(commands.at(-1)?.type, "streamEnd");
    assert.equal(finished, false);
    const packets = commands.filter(command => command.type === "streamChunk").map(command => Buffer.from(command.pcmBase64, "base64"));
    assert.deepEqual(packets.map(packet => packet.length), [4096, 1904]);
    assert.deepEqual(Buffer.concat(packets), bytes);
    assert.ok(commands.every(command => command.id === id));
    harness.emitNative({ type: "playbackFinished", id });
    await pending;
    assert.deepEqual(reportedAt, [1]);
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("pre-aborted native PCM playback sends no commands or completion timers", async () => {
  const commands: NativePlaybackCommand[] = [];
  const harness = await voiceHarness({ sendNative: async command => { commands.push(command); } });
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(harness.nativePlayback()!.stream!(pcm(), controller.signal), { name: "AbortError" });
    assert.deepEqual(commands, []);
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("source failure waits for STOP acknowledgment before rejecting playback", async () => {
  const commands: NativePlaybackCommand[] = [];
  const harness = await voiceHarness({ sendNative: async command => {
    commands.push(command);
    if (command.type === "streamStart") harness.emitNative({ type: "streamReady", id: command.id, maxChunkBytes: 4096 });
  } });
  try {
    async function* failed(): AsyncGenerator<Uint8Array> { throw new Error("Synthetic PCM source failure"); }
    let finished = false;
    const rejected = assert.rejects(harness.nativePlayback()!.stream!(failed()), /Synthetic PCM source failure/)
      .then(() => { finished = true; });
    await flushVoiceTasks();
    assert.deepEqual(commands.map(command => command.type), ["streamStart", "stop"]);
    assert.equal(finished, false);
    harness.emitNative({ type: "playbackStopped", id: commands[0]!.id });
    await rejected;
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("abort during final playback requests STOP once and reports cancellation", async () => {
  const commands: NativePlaybackCommand[] = [];
  const harness = await voiceHarness({ sendNative: async command => {
    commands.push(command);
    if (command.type === "streamStart") harness.emitNative({ type: "streamReady", id: command.id, maxChunkBytes: 4096 });
    if (command.type === "streamChunk") harness.emitNative({ type: "streamChunkAccepted", id: command.id });
    if (command.type === "stop") harness.emitNative({ type: "playbackStopped", id: command.id });
  } });
  try {
    const controller = new AbortController();
    const rejected = assert.rejects(harness.nativePlayback()!.stream!(pcm(), controller.signal), { name: "AbortError" });
    await flushVoiceTasks();
    assert.equal(commands.at(-1)?.type, "streamEnd");
    controller.abort();
    await rejected;
    assert.equal(commands.filter(command => command.type === "stop").length, 1);
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});

test("missing STOP acknowledgment kills the native process after the bounded deadline", async () => {
  const harness = await voiceHarness({ sendNative: async command => {
    if (command.type === "streamStart") harness.emitNative({ type: "streamReady", id: command.id, maxChunkBytes: 4096 });
  } });
  try {
    async function* failed(): AsyncGenerator<Uint8Array> { throw new Error("Synthetic source failure"); }
    const rejected = assert.rejects(harness.nativePlayback()!.stream!(failed()), /Synthetic source failure/);
    await flushVoiceTasks();
    const deadline = [...harness.nativeTimers].find(timer => timer.milliseconds === 2000);
    assert.ok(deadline);
    harness.nativeTimers.delete(deadline);
    deadline.callback();
    await rejected;
    assert.equal(harness.nativeChildKilled(), true);
    assert.equal(harness.nativeTimers.size, 0);
  } finally { await harness.shutdown(); }
});
