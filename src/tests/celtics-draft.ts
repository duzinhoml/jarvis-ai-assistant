import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCelticsFinalScoreDraft } from "../celtics/draft.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

const game = (): VerifiedCelticsGame => ({
  provider: "espn", gameId: "401910098", status: "final", startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
  homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
  awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910098", verifiedAt: "2026-12-14T12:00:00.000Z",
});

test("draft assembly produces a stable game key, factual caption without generated artwork", () => {
  const input = game();
  const createdAt = "2026-12-14T12:01:00.000Z";
  const draft = buildCelticsFinalScoreDraft(input, createdAt)!;
  assert.equal(draft.id, "espn-401910098");
  assert.equal(draft.createdAt, createdAt);
  assert.deepEqual(draft.game, input);
  assert.ok(draft.caption.includes("FINAL ☘️ | Celtics 115, Brooklyn Nets 105"));
  assert.equal("scorecardSvg" in draft, false);
  assert.equal(buildCelticsFinalScoreDraft(input, "2026-12-14T12:02:00.000Z")?.id, draft.id);
  input.awayTeam.score = 999;
  assert.equal(draft.game.awayTeam.score, 115);
  draft.game.homeTeam.displayName = "Changed copy";
  assert.equal(input.homeTeam.displayName, "Brooklyn Nets");
});

test("draft assembly rejects invalid, noncanonical, or earlier-than-verification creation times", () => {
  for (const createdAt of ["invalid", "2026-12-14", "2026-12-14T12:01:00Z", "2026-02-30T12:00:00.000Z", "2026-12-14T11:59:59.999Z"]) {
    assert.equal(buildCelticsFinalScoreDraft(game(), createdAt), null);
  }
  assert.ok(buildCelticsFinalScoreDraft(game(), "2026-12-14T12:00:00.000Z"));
});
