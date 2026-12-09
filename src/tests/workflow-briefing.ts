import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCheckpointBriefing, formatBriefingSection, MAX_BRIEFING_SECTION_CHARACTERS } from "../workflows/briefing.js";

test("briefing sections normalize whitespace and preserve short content", () => {
  assert.equal(formatBriefingSection("  Next step:\n\n  Read\tthe checkpoint.  "), "Next step: Read the checkpoint.");
  assert.equal(formatBriefingSection("None."), "None.");
  assert.equal(formatBriefingSection("x".repeat(160)), "x".repeat(160));
});

test("long briefing sections use a word boundary and a visible truncation marker", () => {
  const result = formatBriefingSection("alpha ".repeat(40));
  assert.ok(result.length <= MAX_BRIEFING_SECTION_CHARACTERS);
  assert.ok(result.endsWith("alpha..."));
  assert.equal(formatBriefingSection("x".repeat(161)), "x".repeat(157) + "...");
});

test("briefing formats every field without modifying the parsed checkpoint", () => {
  const checkpoint = {
    milestone: "milestone ".repeat(40),
    lastCompletedStep: "completed ".repeat(40),
    nextStep: "next ".repeat(60),
    blockers: "blocker ".repeat(40),
  };
  const before = structuredClone(checkpoint);
  const lines = buildCheckpointBriefing(checkpoint).split("\n").map(line => line.trim());
  const labels = ["Current milestone: ", "Last completed step: ", "Next step: ", "Known blockers: "];
  assert.equal(lines.length, 4);
  lines.forEach((line, index) => {
    assert.ok(line.startsWith(labels[index]!));
    assert.ok(line.slice(labels[index]!.length).length <= MAX_BRIEFING_SECTION_CHARACTERS);
    assert.ok(line.endsWith("..."));
  });
  assert.deepEqual(checkpoint, before);
});
