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

test("a named subject excludes another subject's unrequested attributes", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  const selected = selectMemoryContextFacts(
    sharedFacts, "draft a short introduction using my test rovers name",
  );
  assert.deepEqual(selected, [sharedFacts[0], sharedFacts[2]]);
});

test("cross-attribute separation preserves a comparison of both subjects", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  const selected = selectMemoryContextFacts(sharedFacts, "Introduce my test rover and test boat by name");
  assert.deepEqual(new Set(selected.map(fact => fact.key)), new Set(sharedFacts.map(fact => fact.key)));
});

test("an explicitly quoted purpose survives another subject's introduction", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  const selected = selectMemoryContextFacts(
    sharedFacts, "Introduce my test rover by name and quote surveying shallow lakes",
  );
  assert.ok(selected.some(fact => fact.key === "test_rover_name"));
  assert.ok(selected.some(fact => fact.key === "test_boat_purpose"));
});

test("cross-attribute separation also works for a boat request", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  assert.deepEqual(
    selectMemoryContextFacts(sharedFacts, "Introduce my test boat using its name"),
    [sharedFacts[1], sharedFacts[3]],
  );
});

test("a fully matched shorter subject survives a longer subject match", () => {
  const candidates = [
    { key: "rover_name", value: "Amber Kite" },
    { key: "test_rover_purpose", value: "inspecting greenhouse plants" },
  ];
  assert.deepEqual(
    selectMemoryContextFacts(candidates, "Describe my test rover"),
    [candidates[1], candidates[0]],
  );
});

test("cross-attribute separation applies to supported subject follow-ups", () => {
  const sharedFacts = facts.map(fact => ({ ...fact, key: `test_${fact.key}` }));
  const selected = selectMemoryContextFacts(
    sharedFacts, "Tell me more about it", "Describe my test rover",
  );
  assert.deepEqual(new Set(selected.map(fact => fact.key)),
    new Set(["test_rover_name", "test_rover_purpose"]));
});

test("subject filtering preserves the teaching preference for a current explanation", () => {
  const preference = { key: "learning_preference", value: "Try an exercise first" };
  const candidates = [
    ...facts.map(fact => ({ ...fact, key: `test_${fact.key}` })),
    preference,
  ];
  const selected = selectMemoryContextFacts(candidates, "Explain my test rover name");
  assert.ok(selected.includes(preference));
  assert.ok(selected.some(fact => fact.key === "test_rover_purpose"));
  assert.ok(!selected.some(fact => fact.key === "test_boat_purpose"));
});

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
