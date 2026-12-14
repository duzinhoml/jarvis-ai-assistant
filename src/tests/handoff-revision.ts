import { test } from "node:test";
import assert from "node:assert/strict";
import { getHandoffRevision, isHandoffRevision } from "../workflows/handoffRevision.js";

test("revision validation accepts null and lowercase SHA-256 digests", () => {
  assert.equal(isHandoffRevision(null), true);
  assert.equal(isHandoffRevision("0123456789abcdef".repeat(4)), true);
  const revision = getHandoffRevision({ content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" });
  assert.equal(isHandoffRevision(revision), true);
});

test("revision validation rejects omission and malformed identifiers", () => {
  for (const value of [undefined, "", false, 42, {}, [], "a".repeat(63), "a".repeat(65),
    "A".repeat(64), "g".repeat(64), " " + "a".repeat(64), "a".repeat(64) + "\n"]) {
    assert.equal(isHandoffRevision(value), false);
  }
});

test("empty handoffs have no revision", () => {
  assert.equal(getHandoffRevision(null), null);
});

test("identical handoff values produce the same hexadecimal revision regardless of property order", () => {
  const note = { content: "Next: Notes.\nKeep line breaks.", updatedAt: "2026-12-13T15:30:00.000Z" };
  const revision = getHandoffRevision(note);
  assert.match(revision!, /^[a-f0-9]{64}$/);
  assert.equal(getHandoffRevision({ updatedAt: note.updatedAt, content: note.content }), revision);
  assert.equal(getHandoffRevision(JSON.parse(JSON.stringify(note))), revision);
});

test("changing content or save time changes the revision", () => {
  const note = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  const original = getHandoffRevision(note);
  assert.notEqual(getHandoffRevision({ ...note, content: "Next: Review." }), original);
  assert.notEqual(getHandoffRevision({ ...note, updatedAt: "2026-12-13T15:30:00.001Z" }), original);
});
