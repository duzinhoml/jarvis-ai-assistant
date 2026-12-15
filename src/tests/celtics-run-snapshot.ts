import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCelticsDraftRun } from "../celtics/runSnapshot.js";
const id = "12345678-1234-4234-8234-123456789abc";

test("Celtics run parser accepts optional messages and returns isolated snapshots", () => {
  for (const status of ["running", "failed", "cancelled"]) {
    const run = { id, status };
    const parsed = parseCelticsDraftRun(run);
    assert.deepEqual(parsed, run);
    assert.notEqual(parsed, run);
    assert.ok(parseCelticsDraftRun({ ...run, message: "Synthetic status" }));
  }
  assert.ok(parseCelticsDraftRun({ id, status: "completed", outcome: { status: "not_found" } }));
  assert.ok(parseCelticsDraftRun({ id, status: "completed", outcome: { status: "unverified" } }));
});

test("Celtics run parser rejects malformed envelopes and contradictory terminal data", () => {
  for (const input of [null, [], false, {}, { id: "bad", status: "running" },
    { id, status: "unknown" }, { id, status: "running", message: null },
    { id, status: "completed" }, { id, status: "completed", outcome: [] },
    { id, status: "completed", outcome: { status: "unknown" } }]) {
    assert.equal(parseCelticsDraftRun(input), undefined);
  }
  for (const invalid of [null, false, 0, "", {}]) {
    assert.equal(parseCelticsDraftRun({ id, status: "running", outcome: invalid }), undefined);
    assert.equal(parseCelticsDraftRun({ id, status: "completed", outcome: { status: "not_found", draft: invalid } }), undefined);
  }
});

test("Celtics run parser requires validated persisted drafts for draft-bearing results", () => {
  for (const status of ["created", "existing", "source_changed"]) {
    for (const draft of [undefined, null, {}, { id: "espn-123", caption: "Unverified" }]) {
      assert.equal(parseCelticsDraftRun({ id, status: "completed", outcome: { status, draft } }), undefined);
    }
  }
});
