import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCelticsDraftResponse } from "../voice/celticsResponse.js";
import { buildCelticsFinalScoreDraft } from "../celtics/draft.js";
import type { CelticsDraftWorkflowOutcome } from "../celtics/types.js";

const id = "12345678-1234-4234-8234-123456789abc";
const draft = buildCelticsFinalScoreDraft({
  provider: "espn", gameId: "123", status: "final", startsAt: "2026-12-13T20:00:00.000Z",
  homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
  awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-14T12:00:00.000Z",
}, "2026-12-14T12:01:00.000Z")!;

test("Celtics responses keep cancellation silent and never claim uncertain runs succeeded", () => {
  assert.equal(buildCelticsDraftResponse({ status: "cancelled" }), undefined);
  assert.equal(buildCelticsDraftResponse({ status: "finished", run: { id, status: "cancelled" } }), undefined);
  assert.match(buildCelticsDraftResponse({ status: "busy" })!, /already running/);
  assert.match(buildCelticsDraftResponse({ status: "unavailable" })!, /couldn't confirm/);
  for (const status of ["running", "failed", "completed"] as const) {
    assert.match(buildCelticsDraftResponse({ status: "finished", run: { id, status } })!, /couldn't confirm/);
  }
});

test("Celtics responses distinguish every workflow outcome without reading the caption aloud", () => {
  const cases: [CelticsDraftWorkflowOutcome, RegExp][] = [
    [{ status: "created", draft }, /draft is ready/],
    [{ status: "existing", draft }, /No duplicate was created/],
    [{ status: "source_changed", draft }, /source details have changed/],
    [{ status: "not_found" }, /past thirty days/],
    [{ status: "unverified" }, /couldn't verify/],
  ];
  for (const [outcome, expected] of cases) {
    const text = buildCelticsDraftResponse({ status: "finished", run: { id, status: "completed", outcome } })!;
    assert.match(text, expected);
    assert.ok(!text.includes(draft.scorecardSvg));
    assert.ok(!text.includes(draft.caption));
  }
});
