import { test } from "node:test";
import assert from "node:assert/strict";
import { selectMemoryContextFacts } from "../memory/context.js";

// Fictional subjects only; no persisted memory is loaded.
const facts = [
  { key: "rover_name", value: "Amber Kite" },
  { key: "boat_name", value: "Silver Reed" },
  { key: "rover_purpose", value: "inspecting greenhouse plants" },
  { key: "boat_purpose", value: "surveying shallow lakes" },
];

test("a shared subject modifier does not identify a different subject", () => {
  const sharedModifierFacts = [
    { key: "test_rover_name", value: "Amber Kite" },
    { key: "test_boat_name", value: "Silver Reed" },
  ];
  assert.deepEqual(
    selectMemoryContextFacts(sharedModifierFacts, "Introduce my test rover using its name"),
    [sharedModifierFacts[0]],
  );
});

test("a rover-name request excludes another subject's name", () => {
  const selected = selectMemoryContextFacts(facts, "Describe my rover's name");
  assert.ok(selected.some(fact => fact.key === "rover_name"));
  assert.ok(!selected.some(fact => fact.key === "boat_name"));
});

test("a boat-purpose request excludes another subject's purpose", () => {
  const selected = selectMemoryContextFacts(facts, "Explain my boat's purpose");
  assert.ok(selected.some(fact => fact.key === "boat_purpose"));
  assert.ok(!selected.some(fact => fact.key === "rover_purpose"));
});

test("a comparison can retain both explicitly requested subjects", () => {
  const selected = selectMemoryContextFacts(facts, "Compare my rover and boat names");
  assert.ok(selected.some(fact => fact.key === "rover_name"));
  assert.ok(selected.some(fact => fact.key === "boat_name"));
});

test("subject separation preserves explicit complete value references", () => {
  const selected = selectMemoryContextFacts(facts, "Compare my rover's name with Silver Reed");
  assert.ok(selected.some(fact => fact.key === "rover_name"));
  assert.ok(selected.some(fact => fact.key === "boat_name"));
});

test("supported attribute follow-ups retain the previous subject", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  for (const attribute of ["name", "purpose"]) {
    const selected = selectMemoryContextFacts(
      sharedFacts,
      `What about its ${attribute}?`,
      "Describe my test rover",
    );
    assert.ok(selected.some(fact => fact.key === `test_rover_${attribute}`));
    assert.ok(!selected.some(fact => fact.key === `test_boat_${attribute}`));
  }
});

test("one request can select multiple attributes of the same subject", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  assert.deepEqual(
    selectMemoryContextFacts(sharedFacts, "Use my test rover's name and purpose"),
    [sharedFacts[0], sharedFacts[2]],
  );
});

test("an ambiguous attribute request preserves both subjects without inventing one", () => {
  const names = facts.filter(fact => fact.key.endsWith("_name"));
  assert.deepEqual(selectMemoryContextFacts(names, "Describe the name"), names);
  assert.deepEqual(
    selectMemoryContextFacts(names, "Describe the name", "Describe my boat"),
    names,
  );
});
