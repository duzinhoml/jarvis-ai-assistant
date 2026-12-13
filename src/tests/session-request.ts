import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCodingSessionRequest, parseCodingSessionBody } from "../workflows/sessionRequest.js";

test("body parser preserves empty-body requests and validates JSON objects", () => {
  assert.deepEqual(parseCodingSessionBody(""), {});
  assert.deepEqual(parseCodingSessionBody("{}"), {});
  assert.deepEqual(parseCodingSessionBody('{"goal":"  Practice React  "}'), { goal: "Practice React" });
  assert.deepEqual(parseCodingSessionBody('{"goal":"   "}'), {});
});

test("body parser rejects malformed JSON and invalid JSON values", () => {
  for (const body of [" ", "{", '{"goal":}', "null", "[]", "42", '"Practice"',
    '{"goal":42}', '{"goal":"Practice","extra":true}', JSON.stringify({ goal: "x".repeat(301) })]) {
    assert.equal(parseCodingSessionBody(body), null);
  }
});

test("session request accepts an empty object and normalizes blank goals", () => {
  for (const input of [{}, { goal: "" }, { goal: " \t\n " }]) {
    assert.deepEqual(parseCodingSessionRequest(input), {});
  }
});

test("session request trims a goal without mutating the caller or interpreting its text", () => {
  const input = { goal: "  Practice React; do not run commands.  " };
  const result = parseCodingSessionRequest(input);
  assert.deepEqual(result, { goal: "Practice React; do not run commands." });
  assert.equal(input.goal, "  Practice React; do not run commands.  ");
  assert.notEqual(result, input);
});

test("session request enforces the length limit after trimming", () => {
  assert.deepEqual(parseCodingSessionRequest({ goal: `  ${"a".repeat(300)}  ` }), { goal: "a".repeat(300) });
  assert.equal(parseCodingSessionRequest({ goal: "a".repeat(301) }), null);
});

test("session request rejects non-objects and arrays", () => {
  for (const input of [null, undefined, true, 42, "goal", [], [{ goal: "Practice" }]]) {
    assert.equal(parseCodingSessionRequest(input), null);
  }
});

test("session request rejects unknown properties and non-string goals", () => {
  for (const input of [{ extra: true }, { goal: "Practice", extra: true },
    { goal: null }, { goal: undefined }, { goal: 42 }, { goal: false }, { goal: {} }, { goal: [] }]) {
    assert.equal(parseCodingSessionRequest(input), null);
  }
});
