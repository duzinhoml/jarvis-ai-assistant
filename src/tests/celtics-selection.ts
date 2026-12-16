import { test } from "node:test";
import assert from "node:assert/strict";
import { selectLatestCelticsFinal, findEspnScoreboardCandidate } from "../celtics/selection.js";

const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
const finalStatus = { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } };
const event = (id: string, date: string, status = finalStatus) => ({ id, date, competitions: [{ status, competitors: [
  { homeAway: "home", team: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN" }, score: "105" },
  { homeAway: "away", team: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS" }, score: "115" },
] }] });
const schedule = (events: unknown[]) => ({ team: { id: "2", abbreviation: "BOS" }, events });

test("scoreboard lookup parses exactly one matching ID without parsing unrelated scores", () => {
  const game = { ...event("100", "2026-12-13T20:00Z"), status: finalStatus };
  const result = findEspnScoreboardCandidate({ events: [{ id: "999" }, game] }, "100");
  assert.equal(result?.gameId, "100");
  assert.equal(result?.awayTeam.score, 115);
});

test("scoreboard lookup rejects missing, duplicate, malformed, and nonfinal matches", () => {
  const game = { ...event("100", "2026-12-13T20:00Z"), status: finalStatus };
  for (const input of [null, [], {}, { events: [] }, { events: [{ id: "999" }] },
    { events: [game, game] }, { events: [null, game] }, { events: [[], game] },
    { events: [{ ...game, status: { type: { name: "STATUS_IN_PROGRESS", state: "in", completed: false } } }] }]) {
    assert.equal(findEspnScoreboardCandidate(input, "100"), null);
  }
});

test("latest final selection does not depend on schedule ordering", () => {
  const older = event("100", "2026-12-10T20:00Z");
  const newer = event("101", "2026-12-13T20:00Z");
  for (const events of [[older, newer], [newer, older]]) {
    const result = selectLatestCelticsFinal(schedule(events), nowMs);
    assert.equal(result.status, "found");
    if (result.status === "found") {
      assert.equal(result.game.gameId, "101");
      assert.equal(result.game.startsAt, "2026-12-13T20:00:00.000Z");
    }
  }
});

test("duplicate final game IDs and equal-start games fail instead of depending on order", () => {
  const first = event("100", "2026-12-13T20:00Z");
  const sameId = event("100", "2026-12-12T20:00Z");
  const sameStart = event("101", "2026-12-13T20:00Z");
  for (const events of [[first, first], [first, sameId], [sameId, first], [first, sameStart], [sameStart, first]]) {
    assert.deepEqual(selectLatestCelticsFinal(schedule(events), nowMs), { status: "invalid" });
  }
});

test("unfinished games are skipped and an empty or old schedule reports no recent final", () => {
  const scheduled = event("102", "2026-12-15T20:00Z", { period: 0, type: { name: "STATUS_SCHEDULED", state: "pre", completed: false } });
  assert.deepEqual(selectLatestCelticsFinal(schedule([scheduled]), nowMs), { status: "not_found" });
  assert.deepEqual(selectLatestCelticsFinal(schedule([]), nowMs), { status: "not_found" });
  assert.deepEqual(selectLatestCelticsFinal(schedule([event("100", "2026-11-14T11:59Z")]), nowMs), { status: "not_found" });
});

test("the exact 30-day cutoff is eligible while a future final is invalid", () => {
  assert.equal(selectLatestCelticsFinal(schedule([event("100", "2026-11-14T12:00Z")]), nowMs).status, "found");
  assert.deepEqual(selectLatestCelticsFinal(schedule([event("101", "2026-12-14T12:01Z")]), nowMs), { status: "invalid" });
});

test("a malformed completed result prevents silent fallback to an older game", () => {
  const older = event("100", "2026-12-10T20:00Z");
  const broken = event("101", "2026-12-13T20:00Z");
  broken.competitions[0]!.competitors[0]!.score = "invalid";
  for (const events of [[older, broken], [broken, older]]) {
    assert.deepEqual(selectLatestCelticsFinal(schedule(events), nowMs), { status: "invalid" });
  }
});

test("invalid schedule roots, event structures, and clocks fail closed", () => {
  assert.deepEqual(selectLatestCelticsFinal({}, nowMs), { status: "invalid" });
  assert.deepEqual(selectLatestCelticsFinal(schedule([null]), nowMs), { status: "invalid" });
  for (const clock of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(selectLatestCelticsFinal(schedule([]), clock), { status: "invalid" });
  }
});
