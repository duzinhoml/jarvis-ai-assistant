import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyLatestCelticsGame } from "../celtics/retrieve.js";
import type { CelticsVerificationDependencies } from "../celtics/types.js";

const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
const finalStatus = { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } };
function game() {
  return { id: "401910098", date: "2026-12-14T02:30Z", status: finalStatus, competitions: [{ status: finalStatus, competitors: [
    { homeAway: "home", team: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN" }, score: "105" },
    { homeAway: "away", team: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS" }, score: "115" },
  ] }] };
}
const schedule = () => ({ team: { id: "2", abbreviation: "BOS" }, events: [game()] });
const dependencies = (changes: Partial<CelticsVerificationDependencies> = {}): CelticsVerificationDependencies => ({
  fetchSchedule: async () => schedule(),
  fetchScoreboard: async () => ({ events: [game()] }),
  now: () => nowMs,
  ...changes,
});

test("retrieval verifies matching feeds using the Eastern date and shared cancellation signal", async () => {
  const controller = new AbortController();
  const calls: string[] = [];
  const result = await verifyLatestCelticsGame(dependencies({
    fetchSchedule: async signal => { assert.equal(signal, controller.signal); calls.push("schedule"); return schedule(); },
    fetchScoreboard: async (date, signal) => {
      assert.equal(date, "20261213"); assert.equal(signal, controller.signal);
      calls.push("scoreboard"); return { events: [game()] };
    },
  }), controller.signal);
  assert.deepEqual(calls, ["schedule", "scoreboard"]);
  assert.equal(result.status, "verified");
  if (result.status === "verified") {
    assert.equal(result.game.startsAt, "2026-12-14T02:30:00.000Z");
    assert.equal(result.game.verifiedAt, "2026-12-14T12:00:00.000Z");
    assert.equal(result.game.awayTeam.score, 115);
    assert.equal(result.game.sourceUrl, "https://www.espn.com/nba/game/_/gameId/401910098");
  }
});

test("missing recent games and invalid schedules stop before the scoreboard request", async () => {
  for (const [input, status] of [[{ team: { id: "2", abbreviation: "BOS" }, events: [] }, "not_found"], [{}, "unverified"]] as const) {
    let scoreboardCalls = 0;
    assert.deepEqual(await verifyLatestCelticsGame(dependencies({
      fetchSchedule: async () => input,
      fetchScoreboard: async () => { scoreboardCalls++; throw new Error("Unexpected request"); },
    })), { status });
    assert.equal(scoreboardCalls, 0);
  }
});

test("disagreement, duplicate matches, and missing scoreboard games never verify", async () => {
  const different = game(); different.competitions[0]!.competitors[0]!.score = "104";
  for (const scoreboard of [{ events: [different] }, { events: [] }, { events: [game(), game()] }, {}]) {
    assert.deepEqual(await verifyLatestCelticsGame(dependencies({ fetchScoreboard: async () => scoreboard })), { status: "unverified" });
  }
});

test("transport errors propagate without returning a verified result", async () => {
  for (const phase of ["schedule", "scoreboard"]) {
    const failure = new Error(`Synthetic ${phase} failure`);
    await assert.rejects(verifyLatestCelticsGame(dependencies(phase === "schedule"
      ? { fetchSchedule: async () => { throw failure; } }
      : { fetchScoreboard: async () => { throw failure; } })), error => error === failure);
  }
});

test("cancellation before or after either request prevents further work and verification", async () => {
  for (const phase of ["before", "schedule", "scoreboard"]) {
    const controller = new AbortController();
    const reason = new Error("Synthetic cancellation");
    let requests = 0;
    if (phase === "before") controller.abort(reason);
    const pending = verifyLatestCelticsGame(dependencies({
      fetchSchedule: async () => { requests++; if (phase === "schedule") controller.abort(reason); return schedule(); },
      fetchScoreboard: async () => { requests++; controller.abort(reason); return { events: [game()] }; },
    }), controller.signal);
    await assert.rejects(pending, error => error === reason);
    assert.equal(requests, phase === "before" ? 0 : phase === "schedule" ? 1 : 2);
  }
});

test("an invalid verification clock cannot yield a verified game", async () => {
  let calls = 0;
  assert.deepEqual(await verifyLatestCelticsGame(dependencies({ now: () => ++calls === 1 ? nowMs : NaN })), { status: "unverified" });
});
