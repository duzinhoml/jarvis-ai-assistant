import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCelticsFinalScoreCaption } from "../celtics/caption.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

function game(bostonHome: boolean, bostonScore: number, opponentScore: number): VerifiedCelticsGame {
  const boston = { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: bostonScore };
  const opponent = { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: opponentScore };
  return {
    provider: "espn", gameId: "401910098", status: "final", startsAt: "2026-12-14T02:30:00.000Z",
    homeTeam: bostonHome ? boston : opponent, awayTeam: bostonHome ? opponent : boston,
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910098", verifiedAt: "2026-12-14T12:00:00.000Z",
  };
}

test("winning captions put Boston first regardless of home/away placement", () => {
  for (const bostonHome of [true, false]) {
    const input = game(bostonHome, 115, 105);
    assert.equal(buildCelticsFinalScoreCaption(input),
      "FINAL: Boston Celtics 115, Brooklyn Nets 105.\nBoston wins by 10.\nDecember 13, 2026\nSource: " + input.sourceUrl);
  }
});

test("losing captions report the actual opponent and positive margin", () => {
  for (const bostonHome of [true, false]) {
    const input = game(bostonHome, 99, 105);
    assert.equal(buildCelticsFinalScoreCaption(input),
      "FINAL: Boston Celtics 99, Brooklyn Nets 105.\nBoston falls by 6.\nDecember 13, 2026\nSource: " + input.sourceUrl);
  }
});
