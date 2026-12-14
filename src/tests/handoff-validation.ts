import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHandoffContent, parseCodingSessionHandoff, parseCodingSessionHandoffFile, parseHandoffSaveBody, parseHandoffSaveRequest } from "../workflows/handoffValidation.js";

test("save requests require an explicit revision and normalize content", () => {
  for (const expectedRevision of [null, "a".repeat(64)]) {
    const source = { content: "  Next: Review.  ", expectedRevision };
    assert.deepEqual(parseHandoffSaveRequest(source), { content: "Next: Review.", expectedRevision });
    assert.equal(source.content, "  Next: Review.  ");
  }
});

test("save requests reject omitted revisions, unknown properties, and malformed data", () => {
  for (const input of [null, [], {}, { content: "Next: Review." },
    { content: "Next: Review.", expectedRevision: undefined },
    { content: "Next: Review.", expectedRevision: "A".repeat(64) },
    { content: "Next: Review.", expectedRevision: "short" },
    { content: "Next: Review.", expectedRevision: null, extra: true },
    { content: " ", expectedRevision: null }, { content: "x".repeat(2001), expectedRevision: null }]) {
    assert.equal(parseHandoffSaveRequest(input), null);
  }
});

test("handoff save bodies accept only validated content and preserve internal lines", () => {
  assert.deepEqual(parseHandoffSaveBody(JSON.stringify({ content: "  Done: Goals.\nNext: Notes.  ", expectedRevision: null })),
    { content: "Done: Goals.\nNext: Notes.", expectedRevision: null });
  assert.deepEqual(parseHandoffSaveBody(JSON.stringify({ content: "x".repeat(2000), expectedRevision: "a".repeat(64) })),
    { content: "x".repeat(2000), expectedRevision: "a".repeat(64) });
});

test("handoff save bodies reject malformed JSON, blank notes, and client-supplied metadata", () => {
  for (const body of ["", "{", "null", "[]", "42", "{}", '{"content":false}', '{"content":" "}',
    JSON.stringify({ content: "x".repeat(2001), expectedRevision: null }),
    JSON.stringify({ content: "Next: Notes." }),
    JSON.stringify({ content: "Next: Notes.", expectedRevision: "invalid" }),
    JSON.stringify({ content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" })]) {
    assert.equal(parseHandoffSaveBody(body), null);
  }
});

test("handoff files distinguish a valid empty note from invalid storage", () => {
  assert.deepEqual(parseCodingSessionHandoffFile({ version: 1, note: null }), { version: 1, note: null });
  for (const input of [null, [], {}, { version: 1 }, { note: null }, { version: 2, note: null },
    { version: "1", note: null }, { version: 1, note: null, extra: true }, { version: 1, note: {} }]) {
    assert.equal(parseCodingSessionHandoffFile(input), null);
  }
});

test("handoff file validation returns an independent validated note", () => {
  const source = { version: 1, note: { content: " Next: Save notes. ", updatedAt: "2026-12-13T15:30:00.000Z" } };
  const parsed = parseCodingSessionHandoffFile(source)!;
  assert.deepEqual(parsed.note, { content: "Next: Save notes.", updatedAt: source.note.updatedAt });
  parsed.note!.content = "Changed copy";
  assert.equal(source.note.content, " Next: Save notes. ");
});

test("stored handoff validation returns normalized content in a new object", () => {
  const source = { content: "  Completed: Goals.\nNext: Notes.  ", updatedAt: "2026-12-13T15:30:00.000Z" };
  const parsed = parseCodingSessionHandoff(source);
  assert.deepEqual(parsed, { content: "Completed: Goals.\nNext: Notes.", updatedAt: source.updatedAt });
  assert.notEqual(parsed, source);
  assert.ok(source.content.startsWith("  "));
});

test("stored handoff validation rejects missing, additional, and invalid content fields", () => {
  const valid = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  for (const input of [null, [], "note", {}, { content: valid.content }, { updatedAt: valid.updatedAt },
    { ...valid, extra: true }, { ...valid, content: " " }, { ...valid, content: "x".repeat(2001) }]) {
    assert.equal(parseCodingSessionHandoff(input), null);
  }
});

test("stored handoff validation safely rejects invalid or noncanonical timestamps", () => {
  for (const updatedAt of [null, 42, "", "invalid", "2026-12-13", "2026-12-13T15:30:00Z",
    "2026-12-13T10:30:00.000-05:00", "2026-02-30T15:30:00.000Z"]) {
    assert.equal(parseCodingSessionHandoff({ content: "Next: Notes.", updatedAt }), null);
  }
});

test("handoff content trims outer whitespace while preserving internal lines", () => {
  assert.equal(parseHandoffContent(" \nCompleted: Session goals.\n\nNext: Save notes.\n "),
    "Completed: Session goals.\n\nNext: Save notes.");
});

test("handoff content rejects non-text and blank notes", () => {
  for (const value of [null, undefined, 42, false, [], {}, "", " \t\n "]) {
    assert.equal(parseHandoffContent(value), null);
  }
});

test("handoff content applies its limit after trimming", () => {
  assert.equal(parseHandoffContent(`  ${"a".repeat(2000)}  `), "a".repeat(2000));
  assert.equal(parseHandoffContent("a".repeat(2001)), null);
});
