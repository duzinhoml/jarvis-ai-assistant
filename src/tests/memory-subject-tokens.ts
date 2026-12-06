import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getMatchedMemorySubjectTokens,
  isStrictTokenSubset,
} from "../memory/context.js";

test("matched subject tokens expose shared and distinguishing words", () => {
  const request = "Introduce my test rover using its name";
  assert.deepEqual(getMatchedMemorySubjectTokens("test_rover_name", request), ["test", "rover"]);
  assert.deepEqual(getMatchedMemorySubjectTokens("test_boat_name", request), ["test"]);
  assert.deepEqual(getMatchedMemorySubjectTokens("boat_purpose", request), []);
});

test("strict subsets require complete inclusion and an additional distinct token", () => {
  assert.equal(isStrictTokenSubset(["test"], ["test", "rover"]), true);
  assert.equal(isStrictTokenSubset(["rover"], ["boat"]), false);
  assert.equal(isStrictTokenSubset(["test", "rover"], ["rover", "test"]), false);
  assert.equal(isStrictTokenSubset(["test", "rover"], ["test"]), false);
  assert.equal(isStrictTokenSubset(["test", "boat"], ["test", "rover", "name"]), false);
});

test("strict subsets ignore duplicates and handle empty sets", () => {
  assert.equal(isStrictTokenSubset(["test", "test"], ["test", "rover"]), true);
  assert.equal(isStrictTokenSubset(["test"], ["test", "test"]), false);
  assert.equal(isStrictTokenSubset([], ["rover"]), true);
  assert.equal(isStrictTokenSubset([], []), false);
});
