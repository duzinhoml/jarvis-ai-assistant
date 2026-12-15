import { test } from "node:test";
import assert from "node:assert/strict";
import { getEspnScoreboardDate, isCanonicalIsoTimestamp } from "../celtics/dates.js";

test("canonical timestamps require a valid exact ISO representation", () => {
  assert.equal(isCanonicalIsoTimestamp("2026-12-14T12:00:00.000Z"), true);
  for (const value of [null, undefined, 42, {}, "", "invalid", "2026-12-14", "2026-12-14T12:00Z",
    "2026-02-30T12:00:00.000Z", "2026-12-14T07:00:00.000-05:00"]) {
    assert.equal(isCanonicalIsoTimestamp(value), false);
  }
});

test("scoreboard dates use the Eastern calendar day rather than the UTC day", () => {
  assert.equal(getEspnScoreboardDate("2026-12-13T20:00:00.000Z"), "20261213");
  assert.equal(getEspnScoreboardDate("2026-12-14T02:30:00.000Z"), "20261213");
  assert.equal(getEspnScoreboardDate("2026-12-14T05:00:00.000Z"), "20261214");
});

test("Eastern calendar conversion observes daylight saving and year boundaries", () => {
  assert.equal(getEspnScoreboardDate("2026-07-15T03:30:00.000Z"), "20260714");
  assert.equal(getEspnScoreboardDate("2026-07-15T04:00:00.000Z"), "20260715");
  assert.equal(getEspnScoreboardDate("2027-01-01T02:00:00.000Z"), "20261231");
});

test("scoreboard dates reject invalid and noncanonical source timestamps", () => {
  for (const startsAt of ["", "invalid", "2026-12-13", "2026-12-13T20:00Z", "2026-02-30T20:00:00.000Z"]) {
    assert.equal(getEspnScoreboardDate(startsAt), null);
  }
});
