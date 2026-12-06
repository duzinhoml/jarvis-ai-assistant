import { test } from "node:test";
import assert from "node:assert/strict";
import {
  containsMemoryPhrase,
  isMemoryValueMatchEligible,
  matchesMemoryFactValue,
  getMemoryKeyTokens,
  getMemorySubjectTokens,
  hasMemorySubjectMatch,
} from "../memory/context.js";

test("extracts normalized meaningful key and subject tokens", () => {
  assert.deepEqual(getMemoryKeyTokens("color_of_my_rover"), ["color", "rover"]);
  assert.deepEqual(getMemorySubjectTokens("rover_colour"), ["rover"]);
  assert.deepEqual(getMemorySubjectTokens("favorite_color"), ["favorite"]);
  assert.deepEqual(getMemorySubjectTokens("color"), []);
});

test("matches any subject token without requiring phrase order", () => {
  assert.equal(hasMemorySubjectMatch("rover_color", "Use my rover's color"), true);
  assert.equal(hasMemorySubjectMatch("favorite_color", "Use my rover's color"), false);
  assert.equal(hasMemorySubjectMatch("color", "What color?"), false);
  assert.equal(hasMemorySubjectMatch("test_rover_color", "Describe the rover"), true);
  assert.equal(hasMemorySubjectMatch("rover_color", ""), false);
  assert.equal(hasMemorySubjectMatch("favorite_color", "My preferred hue"), true);
});

test("finds complete phrases at the start, middle, and end", () => {
  for (const request of [
    "Amber Kite needs a tagline",
    "Describe Amber Kite briefly",
    "Write a tagline for Amber Kite",
    "Amber Kite",
  ]) {
    assert.equal(containsMemoryPhrase(request, "Amber Kite"), true);
  }
});

test("requires consecutive whole tokens in the same order", () => {
  for (const request of [
    "Describe Amber",
    "Describe Amber Kites",
    "Describe Amber bright Kite",
    "Describe Kite Amber",
  ]) {
    assert.equal(containsMemoryPhrase(request, "Amber Kite"), false);
  }
});

test("continues searching after an incomplete earlier match", () => {
  assert.equal(containsMemoryPhrase("Amber bird and Amber Kite", "Amber Kite"), true);
});

test("normalizes case, punctuation, and existing retrieval aliases", () => {
  assert.equal(containsMemoryPhrase("Describe AMBER-KITE!", "Amber Kite"), true);
  assert.equal(containsMemoryPhrase("My preferred hue", "favorite color"), true);
});

test("rejects empty phrases and phrases longer than the request", () => {
  assert.equal(containsMemoryPhrase("Amber Kite", ""), false);
  assert.equal(containsMemoryPhrase("Amber Kite", "!?"), false);
  assert.equal(containsMemoryPhrase("", "Amber Kite"), false);
  assert.equal(containsMemoryPhrase("Amber", "Amber Kite"), false);
});

test("value eligibility includes two through six tokens only", () => {
  for (const [value, expected] of [
    ["", false],
    ["green", false],
    ["Amber Kite", true],
    ["one two three four five six", true],
    ["one two three four five six seven", false],
  ] as const) {
    assert.equal(isMemoryValueMatchEligible({ key: "test_fact", value }), expected);
  }
});

test("learning preference is excluded even with normalized key spelling", () => {
  const fact = { key: " Learning_Preference ", value: "Practice first" };
  assert.equal(isMemoryValueMatchEligible(fact), false);
  assert.equal(matchesMemoryFactValue(fact, "Practice first"), false);
});

test("value matching requires eligibility and the complete phrase", () => {
  const fact = { key: "test_rover", value: "Amber Kite" };
  assert.equal(matchesMemoryFactValue(fact, "Write a tagline for Amber Kite"), true);
  assert.equal(matchesMemoryFactValue(fact, "Describe Amber"), false);
  assert.equal(matchesMemoryFactValue(fact, "Describe Amber Kites"), false);
  assert.equal(matchesMemoryFactValue({ key: "favorite_color", value: "green" }, "green"), false);
});
