import { test } from "node:test";
import assert from "node:assert/strict";
import { celticsCandidatesAgree, buildVerifiedCelticsGame } from "../celtics/verification.js";
import type { CelticsFinalGameCandidate } from "../celtics/types.js";

const candidate = (): CelticsFinalGameCandidate => ({
  gameId: "401910098", startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
  homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
  awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
});

test("verified games retain game time, provenance, and independent team objects", () => {
  const schedule = candidate();
  const scoreboard = candidate();
  const verifiedAt = "2026-12-14T12:00:00.000Z";
  const result = buildVerifiedCelticsGame(schedule, scoreboard, verifiedAt)!;
  assert.equal(result.provider, "espn");
  assert.equal(result.status, "final");
  assert.equal(result.startsAt, schedule.startsAt);
  assert.equal(result.verifiedAt, verifiedAt);
  assert.equal(result.sourceUrl, "https://www.espn.com/nba/game/_/gameId/401910098");
  result.homeTeam.score = 999;
  result.awayTeam.displayName = "Changed copy";
  assert.equal(schedule.homeTeam.score, 105);
  assert.equal(scoreboard.homeTeam.score, 105);
  assert.equal(schedule.awayTeam.displayName, "Boston Celtics");
});

test("verification rejects disagreement, invalid timestamps, and verification before game time", () => {
  const schedule = candidate();
  const different = candidate(); different.homeTeam.score++;
  assert.equal(buildVerifiedCelticsGame(schedule, different, "2026-12-14T12:00:00.000Z"), null);
  for (const verifiedAt of ["invalid", "2026-12-14", "2026-12-14T12:00:00Z", "2026-02-30T12:00:00.000Z", "2026-12-13T19:59:59.999Z"]) {
    assert.equal(buildVerifiedCelticsGame(schedule, candidate(), verifiedAt), null);
  }
});

test("candidate agreement compares values rather than object identity or property order", () => {
  const schedule = candidate();
  const scoreboard = { awayTeam: { ...schedule.awayTeam }, homeTeam: { ...schedule.homeTeam },
    startsAt: schedule.startsAt, overtimePeriods: schedule.overtimePeriods, gameId: schedule.gameId };
  assert.equal(celticsCandidatesAgree(schedule, scoreboard), true);
});

test("candidate agreement rejects every mismatched field and swapped home/away placement", () => {
  const original = candidate();
  for (const field of ["gameId", "startsAt"] as const) {
    const changed = candidate(); changed[field] += "different";
    assert.equal(celticsCandidatesAgree(original, changed), false);
  }
  for (const side of ["homeTeam", "awayTeam"] as const) {
    for (const field of ["id", "displayName", "abbreviation"] as const) {
      const changed = candidate(); changed[side][field] += "different";
      assert.equal(celticsCandidatesAgree(original, changed), false);
    }
    const changed = candidate(); changed[side].score++;
    assert.equal(celticsCandidatesAgree(original, changed), false);
  }
  assert.equal(celticsCandidatesAgree(original, { ...original, homeTeam: original.awayTeam, awayTeam: original.homeTeam }), false);
});

test("verification retains agreed overtime and rejects regulation versus overtime disagreements", () => {
  for (const overtimePeriods of [0, 1, 2, 3]) {
    const schedule = { ...candidate(), overtimePeriods };
    assert.equal(buildVerifiedCelticsGame(schedule, { ...schedule }, "2026-12-14T12:00:00.000Z")?.overtimePeriods, overtimePeriods);
    const mismatch = { ...schedule, overtimePeriods: overtimePeriods + 1 };
    assert.equal(celticsCandidatesAgree(schedule, mismatch), false);
    assert.equal(buildVerifiedCelticsGame(schedule, mismatch, "2026-12-14T12:00:00.000Z"), null);
  }
});
