import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkSpeechText, chunkText } from "../tts/chunkText.js";

const normalize = (text: string) => text.trim().replace(/\s+/g, " ");

test("chunkText preserves its 200-character default and honors custom limits", () => {
  const text = Array.from({ length: 90 }, (_, index) => `word${index}`).join(" ");
  const ordinary = chunkText(text);
  const smaller = chunkText(text, 80);
  assert.ok(ordinary.some(chunk => chunk.length > 80));
  assert.ok(ordinary.every(chunk => chunk.length <= 200));
  assert.ok(smaller.every(chunk => chunk.length <= 80));
  assert.equal(ordinary.join(" "), text);
  assert.equal(smaller.join(" "), text);
});

test("chunkText rejects invalid limits before processing long words", () => {
  for (const limit of [0, -1, 0.5, NaN, Infinity]) {
    assert.throws(
      () => chunkText("x".repeat(300), limit),
      /Speech chunk length must be a positive integer\./,
    );
  }
});

test("speech chunks handle blank and short text without empty chunks", () => {
  assert.deepEqual(chunkSpeechText(""), []);
  assert.deepEqual(chunkSpeechText(" \t\n "), []);
  assert.deepEqual(chunkSpeechText("  At your service, Sir.  "), ["At your service, Sir."]);
});

test("normalization does not drop or duplicate words when slicing the remainder", () => {
  const input = "  A closure   remembers its outer variables.\n\tIt keeps those bindings available " +
    "when called later.   Each call to the outer function creates its own local bindings.  ";
  const chunks = chunkSpeechText(input);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(" "), normalize(input));
  assert.ok(chunks.every(chunk => chunk.length > 0 && chunk === chunk.trim()));
});

test("the opening preserves a complete sentence longer than the rejected 80-character limit", () => {
  const opening = "A closure is a function that retains access to variables from its surrounding scope even after the outer function has finished running.";
  const remainder = "This preserves private state. Each call can have its own state.";
  const text = `${opening} ${remainder}`;
  const chunks = chunkSpeechText(text);
  assert.ok(opening.length > 80 && opening.length <= 200);
  assert.equal(chunks[0], opening);
  assert.deepEqual(chunks.slice(1), [remainder]);
  assert.ok(chunks.every(chunk => chunk.length <= 200));
  assert.equal(chunks.join(" "), text);
});

test("an exactly 200-character opening sentence is preserved once", () => {
  const prefix = "a".repeat(199) + ".";
  const input = `${prefix} The rest of this response should follow the first chunk.`;
  const chunks = chunkSpeechText(input);
  assert.equal(chunks[0], prefix);
  assert.equal(chunks.join(" "), input);
});

test("oversized unbroken tokens preserve their characters across bounded chunks", () => {
  const token = "x".repeat(530);
  const chunks = chunkSpeechText(token);
  assert.equal(chunks[0]?.length, 200);
  assert.ok(chunks.slice(1).every(chunk => chunk.length > 0 && chunk.length <= 200));
  assert.equal(chunks.join(""), token);
});

test("punctuation and repeated sentences survive first-chunk splitting", () => {
  const input = "Remember this sentence! Remember this sentence! " +
    "Why does it matter? Because a callback can retain access to its enclosing variables. " +
    "Remember this sentence!";
  assert.equal(chunkSpeechText(input).join(" "), input);
});

test("a sentence above the 200-character limit falls back to bounded word chunks", () => {
  const text = Array.from({ length: 100 }, (_, index) => `word${index}`).join(" ") + ".";
  const chunks = chunkSpeechText(text);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length > 0 && chunk.length <= 200));
  assert.equal(chunks.join(" "), text);
});
