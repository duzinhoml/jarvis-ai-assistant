import { test } from "node:test";
import assert from "node:assert/strict";
import { selectMemoryContextFacts } from "../memory/index.js";
import {
  buildMemoryContext,
  buildMemoryRetrievalText,
  isLearningRequest,
  scoreMemoryFact,
} from "../memory/context.js";
import { memoryRetrievalCases } from "./helpers/memory-retrieval-cases.js";

test("help-me-build requests retrieve the saved learning preference", () => {
  const preference = { key: "learning_preference", value: "Attempt code before seeing a solution" };
  const request = "help me build filtering for a search bar.";
  assert.equal(isLearningRequest(request), true);
  assert.deepEqual(selectMemoryContextFacts([preference], request), [preference]);
  assert.equal(isLearningRequest("Help me building materials"), false);
  assert.equal(isLearningRequest("Help me buildable designs"), false);
});

test("color follow-ups exclude color facts belonging to another subject", () => {
  const facts = [
    { key: "favorite_color", value: "green" },
    { key: "rover_color", value: "blue" },
    { key: "test_rover", value: "Amber Kite" },
  ];
  const result = selectMemoryContextFacts(
    facts,
    "What color is it?",
    "Describe my test rover without mentioning its color",
  );
  assert.ok(result.some(fact => fact.key === "rover_color"));
  assert.ok(!result.some(fact => fact.key === "favorite_color"));
});

test("meets the synthetic retrieval targets", () => {
  for (const fixture of memoryRetrievalCases) {
    assert.deepEqual(
      selectMemoryContextFacts(fixture.facts, fixture.request).map(fact => fact.key),
      fixture.expectedKeys,
      fixture.name,
    );
  }
});

test("color filtering keeps the requested subject and supports spelling aliases", () => {
  const facts = [
    { key: "favorite_color", value: "green" },
    { key: "rover_color", value: "red" },
    { key: "code_editor", value: "Visual Studio Code" },
  ];
  for (const request of ["Use my rover's color", "Use my rover's colour", "Use my rover's hue"]) {
    assert.deepEqual(selectMemoryContextFacts(facts, request), [facts[1]]);
  }
  assert.deepEqual(selectMemoryContextFacts(facts, "Use my favorite color"), [facts[0]]);
  assert.deepEqual(selectMemoryContextFacts(facts, "Use my rover and favorite color"), [facts[0], facts[1]]);
});

test("color filtering preserves explicitly named values and other relevant facts", () => {
  const facts = [
    { key: "favorite_color", value: "forest green" },
    { key: "rover_color", value: "red" },
    { key: "test_rover", value: "Amber Kite" },
  ];
  assert.deepEqual(
    selectMemoryContextFacts(facts, "Compare my rover color with forest green"),
    [facts[0], facts[1], facts[2]],
  );
  assert.deepEqual(selectMemoryContextFacts(facts, "Describe my rover"), [facts[1], facts[2]]);
  assert.deepEqual(selectMemoryContextFacts(facts, "What color?"), [facts[0], facts[1]]);
});

test("ranks stronger memory matches before weaker matches", () => {
  const facts = [
    { key: "rover_name", value: "My rover is named Rover" },
    { key: "test_rover", value: "I have a test rover" },
    { key: "code_editor", value: "I use VS Code for programming" },
  ];

  const result = selectMemoryContextFacts(facts, "Describe my test rover");

  const keys = result.map((fact) => fact.key);

  assert.deepEqual(keys, ["test_rover", "rover_name"]);
});

test("skips oversized facts and still selects smaller relevant facts", () => {
  const facts = [
    { key: "test_rover_description", value: "x".repeat(2100) },
    { key: "rover_name", value: "Copper Finch" },
  ];

  const result = selectMemoryContextFacts(facts, "Describe my test rover");

  const keys = result.map((fact) => fact.key);

  assert.deepEqual(keys, ["rover_name"]);
});

test("uses the previous subject without inheriting its teaching request", () => {
  const facts = [
    { key: "test_rover_color", value: "blue" },
    {
      key: "learning_preference",
      value: "attempt exercises before seeing solutions",
    },
  ];

  const result = selectMemoryContextFacts(
    facts,
    "What colour is it?",
    "Explain my test rover",
  );

  const keys = result.map((fact) => fact.key);

  assert.deepEqual(keys, ["test_rover_color"]);
});

test("does not inherit the previous subject for an unrelated request", () => {
  const facts = [
    { key: "test_rover_color", value: "blue" },
    { key: "learning_preference", value: "attempt exercises first" },
  ];

  const result = selectMemoryContextFacts(
    facts,
    "Help me understand TypeScript promises.",
    "Describe my test rover.",
  );

  assert.deepEqual(result.map((fact) => fact.key), ["learning_preference"]);
});

test("counts distinct meaningful words and preserves stored order for ties", () => {
  assert.equal(
    scoreMemoryFact({ key: "my_test_rover_rover", value: "example" }, "Describe my test rover"),
    2,
  );
  const facts = [
    { key: "rover_name", value: "Copper Finch" },
    { key: "rover_color", value: "blue" },
    { key: "test_rover", value: "prototype" },
  ];
  assert.deepEqual(
    selectMemoryContextFacts(facts, "Describe my test rover").map((fact) => fact.key),
    ["test_rover", "rover_name", "rover_color"],
  );
});

test("normalizes spelling in keys, requests, and eligible value phrases", () => {
  assert.equal(scoreMemoryFact({ key: "favorite_color", value: "blue" }, "favourite colour"), 2);
  assert.equal(scoreMemoryFact({ key: "favourite_colour", value: "blue" }, "favorite color"), 2);
  assert.equal(scoreMemoryFact({ key: "code_editor", value: "favorite color" }, "favourite colour"), 1);
});

test("retrieves the color preference through the preferred-hue paraphrase", () => {
  const fixture = memoryRetrievalCases.find(item => item.name === "paraphrased color preference");
  assert.ok(fixture);
  const before = structuredClone(fixture.facts);
  assert.deepEqual(
    selectMemoryContextFacts(fixture.facts, fixture.request).map(fact => fact.key),
    fixture.expectedKeys,
  );
  assert.deepEqual(fixture.facts, before);
});

test("new aliases normalize both keys and requests without double-counting equivalent key tokens", () => {
  assert.equal(scoreMemoryFact({ key: "preferred_hue", value: "green" }, "favorite color"), 2);
  assert.equal(scoreMemoryFact({ key: "favorite_color", value: "green" }, "preferred hue"), 2);
  assert.equal(scoreMemoryFact({ key: "hue_color_colour", value: "green" }, "color"), 1);
  assert.equal(scoreMemoryFact({ key: "code_editor", value: "preferred hue" }, "favorite color"), 1);
});

test("retrieves a named entity through its complete stored value", () => {
  const fixture = memoryRetrievalCases.find(item => item.name === "named entity mentioned through a fact value");
  assert.ok(fixture);
  assert.deepEqual(
    selectMemoryContextFacts(fixture.facts, fixture.request).map(fact => fact.key),
    fixture.expectedKeys,
  );
});

test("scores direct value matches above inherited matches without double counting", () => {
  const fact = { key: "test_rover", value: "Amber Kite" };
  assert.equal(scoreMemoryFact(fact, "Describe Amber Kite"), 1);
  assert.equal(scoreMemoryFact(fact, "Describe Amber Kite", "Describe Amber Kite"), 1);
  assert.equal(scoreMemoryFact(fact, "Tell me more about it", "Describe Amber Kite"), 0.5);
  assert.equal(scoreMemoryFact(fact, "Explain promises", "Describe Amber Kite"), 0);
  assert.equal(scoreMemoryFact(fact, "Describe Amber"), 0);
});

test("recognizes teaching phrases without partial-word matches", () => {
  for (const request of ["Explain closures", "Teach me promises", "Help me understand closures", "Walk me through promises"]) {
    assert.equal(isLearningRequest(request), true, request);
  }
  for (const request of ["My teacher likes blue", "Help me understanding", "Walk me throughout the park", "Help me launch my rover"]) {
    assert.equal(isLearningRequest(request), false, request);
  }
  assert.equal(
    scoreMemoryFact(
      { key: " Learning_Preference ", value: "practice first" },
      "What colour is it?",
      "Explain my test rover",
    ),
    0,
  );
});

test("looks beyond ten oversized candidates while selecting at most ten facts", () => {
  const oversized = Array.from({ length: 10 }, (_, index) => ({
    key: `test_rover_large_${index}`,
    value: "x".repeat(2100),
  }));
  const small = Array.from({ length: 12 }, (_, index) => ({
    key: `rover_fact_${index}`,
    value: "small",
  }));
  assert.deepEqual(
    selectMemoryContextFacts([...oversized, ...small], "Describe my test rover"),
    small.slice(0, 10),
  );
});

test("includes exact-budget JSON and skips a fact one character over budget", () => {
  const exact = { key: "rover", value: "x".repeat(1972) };
  assert.equal(JSON.stringify([exact]).length, 2000);
  assert.deepEqual(selectMemoryContextFacts([exact], "rover"), [exact]);

  const over = { ...exact, value: exact.value + "x" };
  const small = { key: "rover_name", value: "Copper Finch" };
  assert.deepEqual(selectMemoryContextFacts([over, small], "rover"), [small]);
});

test("packs remaining space and accounts for JSON escaping", () => {
  const large = { key: "rover_description", value: "x".repeat(1700) };
  const medium = { key: "rover_details", value: "x".repeat(500) };
  const small = { key: "rover_name", value: "Copper Finch" };
  assert.deepEqual(selectMemoryContextFacts([large, medium, small], "rover"), [large, small]);

  const escaped = { key: "rover_quote", value: '"'.repeat(1100) };
  assert.deepEqual(selectMemoryContextFacts([escaped, small], "rover"), [small]);
});

test("bounds previous context and ignores blank or unrelated context", () => {
  assert.equal(
    buildMemoryRetrievalText("Tell me more about it", "x".repeat(600)),
    "Tell me more about it " + "x".repeat(500),
  );
  for (const previous of [undefined, "", "   "]) {
    assert.equal(buildMemoryRetrievalText("What color is it?", previous), "What color is it?");
  }
  assert.equal(buildMemoryRetrievalText("Explain promises", "Describe my test rover"), "Explain promises");
  assert.equal(
    buildMemoryRetrievalText("Tell me more about Italy", "Describe my test rover"),
    "Tell me more about Italy",
  );
  assert.equal(
    scoreMemoryFact({ key: "test_rover", value: "example" }, "What about its name?", "x".repeat(500) + " test rover"),
    0,
  );
});

test("prioritizes the current question over ten earlier context-only matches", () => {
  const contextOnly = Array.from({ length: 10 }, (_, index) => ({
    key: `test_rover_detail_${index}`,
    value: "unrelated rover detail",
  }));
  const answer = { key: "rover_color", value: "blue" };

  const result = selectMemoryContextFacts(
    [...contextOnly, answer],
    "What color is it?",
    "Describe my test rover",
  );

  assert.equal(result.length, 10);
  assert.deepEqual(result[0], answer);
  assert.deepEqual(result.slice(1), contextOnly.slice(0, 9));
});

test("does not double-count current words or let inherited words outweigh them", () => {
  const current = "What color is it?";
  const previous = "Describe my test rover";
  assert.equal(scoreMemoryFact({ key: "color", value: "blue" }, current, previous), 1);
  assert.equal(scoreMemoryFact({ key: "rover_color", value: "blue" }, current, previous), 1.5);
  assert.equal(scoreMemoryFact({ key: "test_rover", value: "example" }, current, previous), 2 / 3);

  const manyWords = Array.from({ length: 40 }, (_, index) => `word${index}`).join(" ");
  const inheritedScore = scoreMemoryFact(
    { key: manyWords.replaceAll(" ", "_"), value: "example" },
    current,
    manyWords,
  );
  assert.ok(inheritedScore > 0 && inheritedScore < 1);
});

test("returns no context for empty or wholly unusable facts", () => {
  assert.equal(buildMemoryContext([], "rover"), undefined);
  assert.equal(buildMemoryContext([{ key: "code_editor", value: "example" }], "rover"), undefined);
  assert.equal(buildMemoryContext([{ key: "test_rover", value: "x".repeat(2100) }], "rover"), undefined);
});

test("does not mutate facts while ranking, normalizing, and packing", () => {
  const input = [
    Object.freeze({ key: "favourite_colour", value: "Blue" }),
    Object.freeze({ key: "favorite_color_notes", value: "x".repeat(2100) }),
    Object.freeze({ key: "favorite", value: "example" }),
  ];
  const before = structuredClone(input);
  const result = selectMemoryContextFacts(input, "Describe my favorite color");

  assert.deepEqual(result.map((fact) => fact.key), ["favourite_colour", "favorite"]);
  assert.deepEqual(input, before);
});
