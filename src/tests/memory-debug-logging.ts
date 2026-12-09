import { test } from "node:test";
import assert from "node:assert/strict";
import { requestHarness } from "./helpers/request-harness.js";

test("memory diagnostics require the exact opt-in value", async () => {
  for (const memoryDebug of [undefined, "false", "TRUE", "1", "true"]) {
    const harness = requestHarness({
      ...(memoryDebug === undefined ? {} : { memoryDebug }),
      primary: async () => ({ status: "completed", output_text: "A simulated answer." }),
    });
    await harness.processMessage("Describe the rover", [], undefined, undefined,
      [{ key: "rover_name", value: "Amber Kite" }]);
    const logs = harness.logs.filter(args => args[0] === "[memory-retrieval]");
    assert.equal(logs.length, memoryDebug === "true" ? 1 : 0);
    if (logs.length) {
      const report = structuredClone(logs[0]![1]);
      assert.deepEqual(report, {
        selectedCount: 1,
        learningPreferenceIncluded: false,
        decisions: [{ key: "rover_name", score: 1, reason: "selected" }],
      });
      assert.ok(!JSON.stringify(report).includes("Amber Kite"));
      assert.ok(!JSON.stringify(report).includes("Describe the rover"));
    }
  }
});
