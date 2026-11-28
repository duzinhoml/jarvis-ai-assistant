import { test } from "node:test";
import assert from "node:assert/strict";
import { iterateSpeechChunks, streamSpeechSentences, takeSpeechSentence } from "../tts/streamText.js";
import { chunkSpeechText } from "../tts/chunkText.js";
import { deferred } from "./helpers/request-harness.js";

async function* textDeltas(values: string[]) {
  for (const value of values) yield value;
}

async function collectSentences(values: AsyncIterable<string>) {
  const sentences: string[] = [];
  for await (const sentence of values) sentences.push(sentence);
  return sentences;
}

test("extracts one complete sentence including punctuation and trims the remainder's start", () => {
  assert.deepEqual(takeSpeechSentence("Closures remember variables. They can"), {
    sentence: "Closures remember variables.", remainder: "They can",
  });
});

test("preserves incomplete text exactly until a complete boundary arrives", () => {
  for (const text of ["", "  ", "A clo", "A closure remembers", "A closure remembers."]) {
    assert.deepEqual(takeSpeechSentence(text), { sentence: undefined, remainder: text });
  }
});

test("does not mistake a decimal split across deltas for a sentence boundary", () => {
  const first = takeSpeechSentence("The value is 3.");
  assert.equal(first.sentence, undefined);
  const next = takeSpeechSentence(first.remainder + "14. Next");
  assert.deepEqual(next, { sentence: "The value is 3.14.", remainder: "Next" });
});

test("supports question marks and exclamation marks", () => {
  assert.deepEqual(takeSpeechSentence("Ready? Continue"), { sentence: "Ready?", remainder: "Continue" });
  assert.deepEqual(takeSpeechSentence("Done! Next"), { sentence: "Done!", remainder: "Next" });
});

test("drains multiple completed sentences one at a time without losing the partial tail", () => {
  const first = takeSpeechSentence("One. Two? Three");
  const second = takeSpeechSentence(first.remainder);
  const third = takeSpeechSentence(second.remainder);
  assert.equal(first.sentence, "One.");
  assert.equal(second.sentence, "Two?");
  assert.deepEqual(third, { sentence: undefined, remainder: "Three" });
});

test("normalizes only boundary whitespace and preserves the incomplete tail's trailing spaces", () => {
  assert.deepEqual(takeSpeechSentence("  First sentence.\n\t Second part  "), {
    sentence: "First sentence.", remainder: "Second part  ",
  });
});

test("joining fragmented words emits the same completed sentences in order", () => {
  let buffer = "";
  const emitted: string[] = [];
  for (const delta of ["A clo", "sure remembers", " variables", ". ", "It retains ", "sta", "te! ", "Unfinished"]) {
    buffer += delta;
    while (true) {
      const next = takeSpeechSentence(buffer);
      if (next.sentence === undefined) break;
      emitted.push(next.sentence);
      buffer = next.remainder;
    }
  }
  assert.deepEqual(emitted, ["A closure remembers variables.", "It retains state!"]);
  assert.equal(buffer, "Unfinished");
});

test("successful finalization releases a trailing sentence without whitespace or punctuation", () => {
  for (const text of ["Final sentence.", "Final sentence", "  Final sentence!  "]) {
    assert.deepEqual(takeSpeechSentence(text, true), { sentence: text.trim(), remainder: "" });
  }
});

test("finalization does not manufacture speech from blank text", () => {
  for (const text of ["", " \t\n "]) {
    assert.deepEqual(takeSpeechSentence(text, true), { sentence: undefined, remainder: "" });
  }
});

test("finalization still drains completed boundaries before the trailing fragment", () => {
  const first = takeSpeechSentence("First. Second", true);
  assert.deepEqual(first, { sentence: "First.", remainder: "Second" });
  assert.deepEqual(takeSpeechSentence(first.remainder, true), { sentence: "Second", remainder: "" });
});

test("sentence generator joins word fragments and flushes final text only on normal completion", async () => {
  const sentences = await collectSentences(streamSpeechSentences(textDeltas([
    "A clo", "sure remembers", ". Next", " sentence without punctuation",
  ])));
  assert.deepEqual(sentences, ["A closure remembers.", "Next sentence without punctuation"]);
});

test("sentence generator yields nothing for empty or whitespace-only input", async () => {
  assert.deepEqual(await collectSentences(streamSpeechSentences(textDeltas([]))), []);
  assert.deepEqual(await collectSentences(streamSpeechSentences(textDeltas([" ", "\n\t"]))), []);
});

test("yield pauses sentence delivery and avoids reading ahead unnecessarily", async () => {
  let pulls = 0;
  async function* source() {
    pulls++;
    yield "First. Second. ";
    pulls++;
    yield "Final";
  }
  const sentences = streamSpeechSentences(source());
  assert.equal(pulls, 0);
  assert.equal((await sentences.next()).value, "First.");
  assert.equal(pulls, 1);
  assert.equal((await sentences.next()).value, "Second.");
  assert.equal(pulls, 1, "the second sentence was already buffered");
  assert.equal((await sentences.next()).value, "Final");
  assert.equal(pulls, 2);
  assert.equal((await sentences.next()).done, true);
});

test("input failure propagates without flushing an incomplete trailing sentence", async () => {
  async function* source() {
    yield "Complete sentence. Incomplete tail";
    throw new Error("Synthetic stream failure");
  }
  const sentences = streamSpeechSentences(source());
  assert.equal((await sentences.next()).value, "Complete sentence.");
  await assert.rejects(sentences.next(), /Synthetic stream failure/);
  assert.equal((await sentences.next()).done, true);
});

test("ending consumption early closes the upstream iterator without flushing its tail", async () => {
  let closed = false;
  async function* source() {
    try {
      yield "Complete sentence. Partial";
      throw new Error("Upstream should not be read again");
    } finally { closed = true; }
  }
  const sentences = streamSpeechSentences(source());
  assert.equal((await sentences.next()).value, "Complete sentence.");
  await sentences.return(undefined);
  assert.equal(closed, true);
  assert.equal((await sentences.next()).done, true);
});

test("pre-aborted sentence generation never reads its upstream input", async () => {
  const controller = new AbortController();
  controller.abort();
  let reads = 0;
  async function* source() { reads++; yield "Must not speak. "; }
  assert.deepEqual(await collectSentences(streamSpeechSentences(source(), controller.signal)), []);
  assert.equal(reads, 0);
});

test("cancellation while paused at yield suppresses queued sentences and closes input", async () => {
  const controller = new AbortController();
  let closed = false;
  async function* source() {
    try { yield "First. Second. Partial tail"; }
    finally { closed = true; }
  }
  const sentences = streamSpeechSentences(source(), controller.signal);
  assert.equal((await sentences.next()).value, "First.");
  controller.abort();
  assert.equal((await sentences.next()).done, true);
  assert.equal(closed, true);
});

test("a fragment arriving after cancellation is not appended or yielded", async () => {
  const controller = new AbortController();
  const started = deferred<void>();
  const fragment = deferred<string>();
  let closed = false;
  async function* source() {
    try {
      started.resolve();
      yield await fragment.promise;
    } finally { closed = true; }
  }
  const sentences = streamSpeechSentences(source(), controller.signal);
  const pending = sentences.next();
  await started.promise;
  controller.abort();
  fragment.resolve("Late sentence. ");
  assert.equal((await pending).done, true);
  assert.equal(closed, true);
});

test("cancellation at input completion prevents final-tail flushing", async () => {
  const controller = new AbortController();
  async function* source() {
    yield "Incomplete tail";
    controller.abort();
  }
  assert.deepEqual(await collectSentences(streamSpeechSentences(source(), controller.signal)), []);
});

test("chunk iterator preserves existing complete-answer chunking", async () => {
  const input = "A complete opening sentence. " + "Some longer detail follows. ".repeat(20);
  assert.deepEqual(await collectSentences(iterateSpeechChunks(input)), chunkSpeechText(input));
});

test("incoming sentences produce bounded strings in order without losing words", async () => {
  const long = Array.from({ length: 90 }, (_, index) => `word${index}`).join(" ") + ".";
  const chunks = await collectSentences(iterateSpeechChunks(textDeltas([long, "Final sentence."])));
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every(chunk => typeof chunk === "string" && chunk.length <= 200));
  assert.equal(chunks.join(" "), `${long} Final sentence.`);
});

test("streamed chunks apply backpressure and close the sentence input on cancellation", async () => {
  const controller = new AbortController();
  let pulls = 0;
  let closed = false;
  async function* source() {
    try {
      pulls++;
      yield "word ".repeat(90).trim();
      pulls++;
      yield "Must not read this sentence.";
    } finally { closed = true; }
  }
  const chunks = iterateSpeechChunks(source(), controller.signal);
  assert.equal(pulls, 0);
  assert.equal((await chunks.next()).done, false);
  assert.equal(pulls, 1);
  controller.abort();
  assert.equal((await chunks.next()).done, true);
  assert.equal(pulls, 1);
  assert.equal(closed, true);
});

test("pre-aborted chunk iteration never reads a sentence or yields a static chunk", async () => {
  const controller = new AbortController();
  controller.abort();
  let reads = 0;
  async function* source() { reads++; yield "Not spoken."; }
  assert.deepEqual(await collectSentences(iterateSpeechChunks(source(), controller.signal)), []);
  assert.deepEqual(await collectSentences(iterateSpeechChunks("Not spoken.", controller.signal)), []);
  assert.equal(reads, 0);
});

test("chunk iteration propagates input failure without manufacturing a final chunk", async () => {
  async function* source() {
    yield "Complete sentence.";
    throw new Error("Synthetic sentence input failure");
  }
  const chunks = iterateSpeechChunks(source());
  assert.equal((await chunks.next()).value, "Complete sentence.");
  await assert.rejects(chunks.next(), /Synthetic sentence input failure/);
});
