import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getMatchedMemorySubjectTokens,
  isStrictTokenSubset,
  isMemoryFollowUpRequest,
} from "../memory/context.js";

test("attribute follow-up variants preserve complete-word boundaries", () => {
  for (const request of ["What's its color?", "What’s its colour?", "What is its hue?",
    "What's its name?", "What’s its name?", "What is its name?",
    "What's its purpose?", "What’s its purpose?", "What is its purpose?"]) {
    assert.equal(isMemoryFollowUpRequest(request), true, request);
  }
  for (const request of ["What's its coloration?", "What is its colorful design?",
    "What's its namesake?", "What is its purposeful design?", "What's its location?"]) {
    assert.equal(isMemoryFollowUpRequest(request), false, request);
  }
});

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
