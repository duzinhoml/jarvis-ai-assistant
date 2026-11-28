import { test } from "node:test";
import assert from "node:assert/strict";
import { createSpeechReplay } from "../tts/speechReplay.js";
import { deferred } from "./helpers/request-harness.js";

async function collect(input: AsyncIterable<string>) {
  const values: string[] = [];
  for await (const value of input) values.push(value);
  return values;
}

test("fallback replays consumed strings then resumes the same source without duplicate reads", async () => {
  let reads = 0;
  let closed = false;
  async function* source() {
    try {
      reads++; yield "first";
      reads++; yield "second";
      reads++; yield "third";
    } finally { closed = true; }
  }
  const replay = createSpeechReplay(source());
  const primary = replay.primary();
  assert.equal((await primary.next()).value, "first");
  await primary.return(undefined);
  assert.equal(closed, false, "ending the attempt must preserve the underlying source for fallback");
  assert.deepEqual(await collect(replay.replay()), ["first", "second", "third"]);
  assert.equal(reads, 3);
  assert.equal(closed, true);
  await replay.close();
});

test("commit prevents a new replay without interrupting the primary input", async () => {
  async function* source() { yield "first"; yield "second"; }
  const replay = createSpeechReplay(source());
  const primary = replay.primary();
  assert.equal((await primary.next()).value, "first");
  replay.commit();
  assert.equal((await primary.next()).value, "second");
  await assert.rejects(collect(replay.replay()), /unavailable after playback starts/);
  await replay.close();
});

test("commit during fallback does not discard the remaining saved strings", async () => {
  async function* source() { yield "first"; yield "second"; yield "third"; }
  const replay = createSpeechReplay(source());
  const primary = replay.primary();
  await primary.next(); await primary.next();
  await primary.return(undefined);
  const fallback = replay.replay();
  assert.equal((await fallback.next()).value, "first");
  replay.commit();
  assert.equal((await fallback.next()).value, "second");
  assert.equal((await fallback.next()).value, "third");
  assert.equal((await fallback.next()).done, true);
  await replay.close();
});

test("explicit close is idempotent and closes the retained source", async () => {
  let closes = 0;
  async function* source() {
    try { yield "first"; yield "second"; }
    finally { closes++; }
  }
  const replay = createSpeechReplay(source());
  const primary = replay.primary();
  await primary.next();
  await replay.close(); await replay.close();
  assert.equal(closes, 1);
  assert.equal((await primary.next()).done, true);
});

test("close prevents reading any new input", async () => {
  let reads = 0;
  async function* source() { reads++; yield "first"; }
  const replay = createSpeechReplay(source());
  await replay.close();
  assert.deepEqual(await collect(replay.primary()), []);
  assert.equal(reads, 0);
});

test("a late source result after close is not yielded", async () => {
  const next = deferred<IteratorResult<string>>();
  let closes = 0;
  const replay = createSpeechReplay({ [Symbol.asyncIterator]: () => ({
    next: () => next.promise,
    return: async () => { closes++; return { done: true, value: undefined }; },
  }) });
  const primary = replay.primary();
  const pending = primary.next();
  await replay.close();
  next.resolve({ done: false, value: "obsolete" });
  assert.equal((await pending).done, true);
  assert.equal(closes, 1);
});

test("closing fallback after its first saved string suppresses the remaining strings", async () => {
  async function* source() { yield "first"; yield "second"; }
  const replay = createSpeechReplay(source());
  const primary = replay.primary();
  await primary.next(); await primary.next();
  await primary.return(undefined);
  const fallback = replay.replay();
  await fallback.next();
  await replay.close();
  assert.equal((await fallback.next()).done, true);
});
