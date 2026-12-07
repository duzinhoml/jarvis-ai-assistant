import { test } from "node:test";
import assert from "node:assert/strict";
import { retrieveMemoryContext, selectMemoryContextFacts } from "../memory/context.js";

test("plural subject transcription preserves distinguishing subject matches", () => {
  const facts = [
    { key: "test rover name", value: "Amber Kite" },
    { key: "test boat name", value: "Silver Reed" },
  ];
  for (const [request, selectedKey, rejectedKey] of [
    ["draft a short introduction using my test rovers name", "test rover name", "test boat name"],
    ["draft a short introduction using my test boats name", "test boat name", "test rover name"],
  ] as const) {
    const result = retrieveMemoryContext(facts, request);
    assert.deepEqual(result.selectedFacts.map(fact => fact.key), [selectedKey]);
    assert.deepEqual(result.decisions.find(item => item.key === selectedKey),
      { key: selectedKey, score: 3, reason: "selected" });
    assert.equal(result.decisions.find(item => item.key === rejectedKey)?.reason, "weaker_subject_match");
  }
});

test("diagnostics distinguish absent subjects from weaker shared-word matches", () => {
  const facts = [
    { key: "test_rover_name", value: "Amber Kite" },
    { key: "test_boat_name", value: "Silver Reed" },
    { key: "person_name", value: "Morgan Vale" },
    { key: "code_editor", value: "Private editor value" },
  ];
  const result = retrieveMemoryContext(facts, "Describe my test rover name");
  assert.deepEqual(result.selectedFacts, [facts[0]]);
  assert.deepEqual(Object.fromEntries(result.decisions.map(item => [item.key, item.reason])), {
    test_rover_name: "selected",
    test_boat_name: "weaker_subject_match",
    person_name: "subject_mismatch",
    code_editor: "no_match",
  });
  assert.equal(result.decisions.length, facts.length);
  for (const decision of result.decisions) {
    assert.deepEqual(Object.keys(decision).sort(), ["key", "reason", "score"]);
    assert.equal(typeof decision.score, "number");
  }
});

test("budget diagnostics record skipped facts while allowing later small facts", () => {
  const facts = [
    { key: "rover_large", value: "x".repeat(2100) },
    { key: "rover_small", value: "small" },
  ];
  const result = retrieveMemoryContext(facts, "Describe my rover");
  assert.deepEqual(result.selectedFacts, [facts[1]]);
  assert.deepEqual(result.decisions.map(item => item.reason), ["character_budget", "selected"]);
});

test("every fact beyond the selection limit gets a decision", () => {
  const facts = Array.from({ length: 13 }, (_, index) => ({ key: `rover_${index}`, value: "small" }));
  const result = retrieveMemoryContext(facts, "Describe my rover");
  assert.deepEqual(result.selectedFacts, facts.slice(0, 10));
  assert.equal(result.decisions.length, 13);
  assert.deepEqual(result.decisions.slice(10).map(item => item.reason), Array(3).fill("fact_limit"));
});

test("diagnostic retrieval preserves wrapper output and does not mutate input", () => {
  const facts = [{ key: "rover_name", value: "Amber Kite" }];
  const before = structuredClone(facts);
  assert.deepEqual(retrieveMemoryContext(facts, "Describe Amber Kite").selectedFacts,
    selectMemoryContextFacts(facts, "Describe Amber Kite"));
  assert.deepEqual(facts, before);
  assert.deepEqual(retrieveMemoryContext([], "Describe my rover"), { selectedFacts: [], decisions: [] });
});
