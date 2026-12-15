import { test } from "node:test";
import assert from "node:assert/strict";
import { escapeSvgText, buildCelticsScorecard } from "../celtics/scorecard.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

test("scorecards show verified scores, Eastern date, and the correct Boston outcome", () => {
  for (const bostonHome of [true, false]) {
    for (const bostonScore of [115, 99]) {
      const boston = { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: bostonScore };
      const opponent = { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 };
      const game: VerifiedCelticsGame = {
        provider: "espn", gameId: "401910098", status: "final", startsAt: "2026-12-14T02:30:00.000Z",
        homeTeam: bostonHome ? boston : opponent, awayTeam: bostonHome ? opponent : boston,
        sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910098", verifiedAt: "2026-12-14T12:00:00.000Z",
      };
      const svg = buildCelticsScorecard(game);
      assert.match(svg, /width="1080" height="1350"/);
      assert.ok(svg.includes(`Final: Boston Celtics ${bostonScore}, Brooklyn Nets 105`));
      assert.ok(svg.includes(bostonScore > 105 ? "BOSTON WINS" : "BOSTON FALLS"));
      assert.ok(svg.includes("December 13, 2026"));
      assert.ok(svg.includes(`>${bostonScore}</text>`));
      assert.ok(svg.includes(">105</text>"));
      opponent.displayName = '<script>alert("name")</script> & Nets';
      const escaped = buildCelticsScorecard(game);
      assert.ok(!escaped.includes("<script>"));
      assert.ok(escaped.includes("&lt;script&gt;"));
      assert.ok(escaped.includes("&amp; Nets"));
      assert.ok(!svg.includes("<image"), "scorecard should not fetch external assets");
    }
  }
});

test("SVG text escapes markup, quotes, and ampersands without double-escaping replacements", () => {
  assert.equal(escapeSvgText('&<>"\''), "&amp;&lt;&gt;&quot;&apos;");
  assert.equal(escapeSvgText('<script>"A&B"</script>'), "&lt;script&gt;&quot;A&amp;B&quot;&lt;/script&gt;");
});

test("SVG text preserves ordinary names and treats entity-like input as literal text", () => {
  assert.equal(escapeSvgText("Boston Celtics"), "Boston Celtics");
  assert.equal(escapeSvgText("&lt;name&gt;"), "&amp;lt;name&amp;gt;");
});
