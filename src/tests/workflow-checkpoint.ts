import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProjectCheckpoint } from "../workflows/checkpoint.js";

const sections = [
  ["Current milestone and goal", "Prepare a coding session.\nOpen the workspace."],
  ["Last completed step", "Defined workflow types."],
  ["Next small step", "Read the checkpoint."],
  ["Known blockers", "None."],
] as const;
const document = sections.map(([heading, body]) => `## ${heading}\n\n${body}\n`).join("\n");

test("checkpoint parser preserves paragraphs and supports LF and CRLF", () => {
  const expected = {
    milestone: "Prepare a coding session.\nOpen the workspace.",
    lastCompletedStep: "Defined workflow types.",
    nextStep: "Read the checkpoint.",
    blockers: "None.",
  };
  for (const content of [document, document.replaceAll("\n", "\r\n")]) {
    assert.deepEqual(parseProjectCheckpoint(content), expected);
  }
});

test("checkpoint parser rejects each missing or blank required section", () => {
  for (let index = 0; index < sections.length; index++) {
    const missing = sections.filter((_, item) => item !== index)
      .map(([heading, body]) => `## ${heading}\n${body}`).join("\n");
    assert.equal(parseProjectCheckpoint(missing), undefined);
    const blank = sections.map(([heading, body], item) =>
      `## ${heading}\n${item === index ? "  \n\t" : body}`).join("\n");
    assert.equal(parseProjectCheckpoint(blank), undefined);
  }
  assert.equal(parseProjectCheckpoint(""), undefined);
});

test("checkpoint parser ignores preamble and stops collecting at unknown sections", () => {
  const content = `# Project checkpoint\nIgnore this preamble.\n${document}\n## Extra notes\nNot a blocker.\n`;
  assert.deepEqual(parseProjectCheckpoint(content), parseProjectCheckpoint(document));
});

test("checkpoint parser rejects duplicate required headings including empty first occurrences", () => {
  for (const [heading] of sections) {
    assert.equal(parseProjectCheckpoint(`${document}\n## ${heading}\nConflicting text.`), undefined);
    assert.equal(parseProjectCheckpoint(`## ${heading}\n${document}`), undefined);
  }
});
