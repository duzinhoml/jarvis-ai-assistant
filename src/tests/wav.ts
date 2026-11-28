import { test } from "node:test";
import assert from "node:assert/strict";
import { createWavBuffer } from "../audio/wav.js";

test("WAV defaults preserve the microphone's mono 16-bit 16 kHz format", () => {
  const pcm = Buffer.alloc(32000);
  const wav = createWavBuffer(pcm);
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.toString("ascii", 12, 16), "fmt ");
  assert.equal(wav.readUInt32LE(16), 16);
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(28), 32000);
  assert.equal(wav.readUInt16LE(32), 2);
  assert.equal(wav.readUInt16LE(34), 16);
});

test("24 kHz WAV declares the correct sample rate, byte rate, and file sizes", () => {
  const pcm = Buffer.alloc(48000);
  const wav = createWavBuffer(pcm, 24000);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(28), 48000);
  assert.equal(wav.toString("ascii", 36, 40), "data");
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.length, pcm.length + 44);
});

test("16 kHz and 24 kHz headers both describe one second of matching PCM", () => {
  for (const sampleRate of [16000, 24000]) {
    const wav = createWavBuffer(Buffer.alloc(sampleRate * 2), sampleRate);
    assert.equal(wav.readUInt32LE(40) / wav.readUInt32LE(28), 1);
  }
});

test("wrapping signed PCM preserves sample bytes and does not alter the input", () => {
  const samples = [-32768, -1, 0, 1, 32767];
  const pcm = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => pcm.writeInt16LE(sample, index * 2));
  const before = Buffer.from(pcm);
  const wav = createWavBuffer(pcm, 24000);
  assert.deepEqual(pcm, before);
  assert.deepEqual(wav.subarray(44), before);
  assert.deepEqual(samples.map((_, index) => wav.readInt16LE(44 + index * 2)), samples);
  pcm.fill(0);
  assert.deepEqual(wav.subarray(44), before);
});
