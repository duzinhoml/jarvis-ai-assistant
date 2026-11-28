import { test } from "node:test";
import assert from "node:assert/strict";
import { isNativePlaybackEvent } from "../audio/microphone.js";

test("native playback validates existing terminal events and streaming acknowledgments", () => {
  for (const value of [
    { type: "playbackFinished", id: 1 },
    { type: "playbackStopped", id: 2 },
    { type: "playbackError", id: 3, message: "Synthetic failure" },
    { type: "streamReady", id: 4, maxChunkBytes: 4096 },
    { type: "streamChunkAccepted", id: Number.MAX_SAFE_INTEGER },
  ]) assert.equal(isNativePlaybackEvent(value), true);
});

test("all native event types reject invalid request IDs", () => {
  for (const type of ["playbackFinished", "playbackStopped", "playbackError", "streamReady", "streamChunkAccepted"]) {
    for (const id of [undefined, null, true, "1", 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal(isNativePlaybackEvent({ type, id, maxChunkBytes: 4096, message: "Synthetic" }), false);
    }
  }
});

test("stream readiness requires the supported numeric chunk limit", () => {
  for (const maxChunkBytes of [undefined, null, "4096", 0, 4095, 8192]) {
    assert.equal(isNativePlaybackEvent({ type: "streamReady", id: 1, maxChunkBytes }), false);
  }
});

test("malformed and unknown native events are rejected", () => {
  for (const value of [null, undefined, true, "streamReady", {}, { id: 1 },
    { type: "unknown", id: 1 }, { type: "playbackError", id: 1 },
    { type: "playbackError", id: 1, message: 5 }]) {
    assert.equal(isNativePlaybackEvent(value), false);
  }
});
