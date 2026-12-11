import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCheckpointBriefing, buildGitStatusBriefing, formatBriefingSection, MAX_BRIEFING_SECTION_CHARACTERS } from "../workflows/briefing.js";

test("briefing sections normalize whitespace and preserve short content", () => {
  assert.equal(formatBriefingSection("  Next step:\n\n  Read\tthe checkpoint.  "), "Next step: Read the checkpoint.");
  assert.equal(formatBriefingSection("None."), "None.");
  assert.equal(formatBriefingSection("x".repeat(160)), "x".repeat(160));
});

test("Git briefing reports detached HEAD and independent file counts without modifying its input", () => {
  const summary = { branch: null, stagedFiles: 2, unstagedFiles: 3, untrackedFiles: 1 };
  const before = structuredClone(summary);
  assert.deepEqual(buildGitStatusBriefing(summary).split("\n").map(line => line.trim()), [
    "Git branch: detached HEAD", "Staged files: 2", "Unstaged files: 3", "Untracked files: 1",
  ]);
  assert.deepEqual(summary, before);
});

test("Git briefing bounds long branch labels without removing its file counts", () => {
  const summary = { branch: "feature/" + "x".repeat(200), stagedFiles: 0, unstagedFiles: 0, untrackedFiles: 0 };
  const lines = buildGitStatusBriefing(summary).split("\n").map(line => line.trim());
  assert.equal(lines[0]!.slice("Git branch: ".length).length, 160);
  assert.ok(lines[0]!.endsWith("..."));
  assert.equal(lines[3], "Untracked files: 0");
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
