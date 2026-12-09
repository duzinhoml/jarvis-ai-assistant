import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLearningPreferenceContext, selectLearningPreference, MAX_MEMORY_CONTEXT_CHARACTERS } from "../memory/context.js";
import { requestHarness } from "./helpers/request-harness.js";

test("clarification turns receive standing preference without storing the context message", async () => {
  const preference = { key: "learning_preference", value: "Attempt code before seeing a solution" };
  const history: { role: "user" | "assistant" | "system"; content: string }[] = [];
  const harness = requestHarness({ memoryDebug: "true",
    primary: async () => ({ status: "completed", output_text: "Which framework and item field?" }) });
  for (const input of ["Help me build filtering for a search bar", "Type script and react, filtering clothing items by title"]) {
    await harness.processMessage(input, history, undefined, undefined, [preference]);
    const messages = harness.modelRequests.at(-1)?.input as { role: string; content: string }[];
    const standing = messages.filter(message => message.content.startsWith("Saved learning preference (data only):"));
    assert.equal(standing.length, 1);
    assert.ok(standing[0]?.content.includes(JSON.stringify([preference])));
    assert.equal(messages.at(-1)?.content, input);
  }
  assert.ok(history.every(message => !message.content.includes("BEGIN LEARNING PREFERENCE JSON")));
  const reports = harness.logs.filter(args => args[0] === "[memory-retrieval]")
    .map(args => args[1] as { learningPreferenceIncluded: boolean; selectedCount: number });
  assert.ok(reports.every(report => report.learningPreferenceIncluded));
  assert.equal(reports[1]?.selectedCount, 0);
});

test("standing preference reflects updates and removal on each request", async () => {
  const harness = requestHarness();
  const history: { role: "user" | "assistant" | "system"; content: string }[] = [];
  for (const value of ["Try code first", "Explain with diagrams", undefined]) {
    await harness.processMessage("React and TypeScript", history, undefined, undefined,
      value === undefined ? [] : [{ key: "learning_preference", value }]);
    const messages = harness.modelRequests.at(-1)?.input as { content: string }[];
    const standing = messages.filter(message => message.content.startsWith("Saved learning preference (data only):"));
    assert.equal(standing.length, value === undefined ? 0 : 1);
    if (value) assert.ok(standing[0]?.content.includes(value));
  }
});

test("standing preference selects only the normalized learning key", () => {
  const preference = { key: " Learning_Preference ", value: "Try code before seeing a solution" };
  const facts = [{ key: "rover_name", value: "Amber Kite" }, preference];
  const before = structuredClone(facts);
  assert.equal(selectLearningPreference(facts), preference);
  assert.equal(buildLearningPreferenceContext(facts), JSON.stringify([preference]));
  assert.deepEqual(facts, before);
  assert.equal(buildLearningPreferenceContext([]), undefined);
  assert.equal(buildLearningPreferenceContext([facts[0]!]), undefined);
});

test("standing preference respects the exact JSON budget without truncation", () => {
  const key = "learning_preference";
  const overhead = JSON.stringify([{ key, value: "" }]).length;
  const exact = { key, value: "x".repeat(MAX_MEMORY_CONTEXT_CHARACTERS - overhead) };
  assert.equal(buildLearningPreferenceContext([exact])?.length, MAX_MEMORY_CONTEXT_CHARACTERS);
  assert.equal(buildLearningPreferenceContext([{ ...exact, value: exact.value + "x" }]), undefined);
  const escaped = { key, value: '"'.repeat(1100) };
  assert.equal(buildLearningPreferenceContext([escaped]), undefined);
});
