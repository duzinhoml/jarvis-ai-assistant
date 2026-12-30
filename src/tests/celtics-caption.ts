import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCelticsFinalScoreCaption } from "../celtics/caption.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

function game(
  bostonHome: boolean,
  bostonScore: number,
  opponentScore: number,
): VerifiedCelticsGame {
  const boston = {
    id: "2",
    displayName: "Boston Celtics",
    abbreviation: "BOS",
    score: bostonScore,
  };
  const opponent = {
    id: "17",
    displayName: "Brooklyn Nets",
    abbreviation: "BKN",
    score: opponentScore,
  };
  return {
    provider: "espn",
    gameId: "401910098",
    status: "final",
    startsAt: "2026-12-14T02:30:00.000Z",
    overtimePeriods: 0,
    homeTeam: bostonHome ? boston : opponent,
    awayTeam: bostonHome ? opponent : boston,
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910098",
    verifiedAt: "2026-12-14T12:00:00.000Z",
  };
}

test("winning captions put Boston first regardless of home/away placement", () => {
  for (const bostonHome of [true, false]) {
    const input = game(bostonHome, 115, 105);
    assert.equal(
      buildCelticsFinalScoreCaption(input),
      "FINAL ☘️ | Celtics 115, Brooklyn Nets 105\n\nBoston gets the win over Brooklyn Nets.\n\nWho stood out to you tonight?\n\n#DifferentHere #Celtics #BleedGreen",
    );
  }
});

test("losing captions keep Boston first and use the requested loss wording", () => {
  for (const bostonHome of [true, false]) {
    const input = game(bostonHome, 99, 105);
    assert.equal(
      buildCelticsFinalScoreCaption(input),
      "FINAL | Celtics 99, Brooklyn Nets 105\n\nBoston falls to Brooklyn Nets.\n\nWhat do you want to see Boston do differently next game?\n\n#DifferentHere #Celtics #BleedGreen",
    );
  }
});

test("captions label verified overtime for wins and losses without source URLs and with the requested hashtags", () => {
  for (const bostonHome of [true, false]) {
    for (const won of [true, false]) {
      for (const [overtimePeriods, label] of [
        [0, "FINAL"],
        [1, "FINAL (OT)"],
        [2, "FINAL (2OT)"],
        [3, "FINAL (3OT)"],
      ] as const) {
        const input = {
          ...game(bostonHome, won ? 115 : 99, 105),
          overtimePeriods,
        };
        const caption = buildCelticsFinalScoreCaption(input);
        const scoreLine = `${label}${won ? " ☘️" : ""} | Celtics ${won ? 115 : 99}, Brooklyn Nets 105`;
        assert.equal(caption.split("\n")[0], scoreLine);
        assert.ok(caption.includes("\n\nBoston "));
        assert.ok(!caption.includes(input.sourceUrl));
        assert.ok(!caption.includes("http"));
        assert.ok(caption.endsWith("#DifferentHere #Celtics #BleedGreen"));
        assert.equal(
          input.sourceUrl,
          "https://www.espn.com/nba/game/_/gameId/401910098",
        );
      }
    }
  }
});
