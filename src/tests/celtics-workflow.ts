import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { draftLatestCelticsFinal } from "../celtics/workflow.js";
import { createCelticsDraftStore } from "../celtics/store.js";
import type { CelticsDraftWorkflowDependencies } from "../celtics/types.js";

const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
const status = { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } };
function event(bostonScore = "115") {
  return { id: "401910098", date: "2026-12-13T20:00Z", status, competitions: [{ status, competitors: [
    { homeAway: "home", team: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN" }, score: "105" },
    { homeAway: "away", team: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS" }, score: bostonScore },
  ] }] };
}
function dependencies(saveDraft: CelticsDraftWorkflowDependencies["saveDraft"], score = "115"): CelticsDraftWorkflowDependencies {
  return { verification: {
    now: () => nowMs,
    fetchSchedule: async () => ({ team: { id: "2", abbreviation: "BOS" }, events: [event(score)] }),
    fetchScoreboard: async () => ({ events: [event(score)] }),
  }, saveDraft };
}

test("the complete workflow creates one draft under concurrent requests and reuses it after restart", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-workflow-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  const store = createCelticsDraftStore(path);
  const deps = dependencies(store.saveIfNew);
  const outcomes = await Promise.all([draftLatestCelticsFinal(deps), draftLatestCelticsFinal(deps)]);
  assert.deepEqual(outcomes.map(outcome => outcome.status), ["created", "existing"]);
  assert.equal((await store.list()).length, 1);
  const restarted = createCelticsDraftStore(path);
  const repeated = await draftLatestCelticsFinal(dependencies(restarted.saveIfNew));
  assert.equal(repeated.status, "existing");
  if (repeated.status === "existing") {
    assert.ok(repeated.draft.caption.includes("Celtics 115"));
    assert.equal("scorecardSvg" in repeated.draft, false);
    assert.equal(repeated.draft.game.sourceUrl, "https://www.espn.com/nba/game/_/gameId/401910098");
  }
  assert.equal((await restarted.list()).length, 1);
  const changed = await draftLatestCelticsFinal(dependencies(restarted.saveIfNew, "116"));
  assert.equal(changed.status, "source_changed");
  assert.equal((await restarted.list())[0]!.game.awayTeam.score, 115);
});

test("unavailable recent games, disagreement, and invalid creation clocks never save", async () => {
  let saves = 0;
  for (const mode of ["not_found", "disagreement", "clock"] as const) {
    const deps = dependencies(async () => { saves++; throw new Error("Unexpected save"); });
    if (mode === "not_found") deps.verification.fetchSchedule = async () => ({ team: { id: "2", abbreviation: "BOS" }, events: [] });
    if (mode === "disagreement") deps.verification.fetchScoreboard = async () => ({ events: [event("116")] });
    if (mode === "clock") { let calls = 0; deps.verification.now = () => ++calls === 3 ? NaN : nowMs; }
    assert.deepEqual(await draftLatestCelticsFinal(deps), { status: mode === "not_found" ? "not_found" : "unverified" });
  }
  assert.equal(saves, 0);
});

test("source and storage errors propagate without a success outcome", async () => {
  const failure = new Error("Synthetic failure");
  for (const mode of ["source", "storage"]) {
    const deps = dependencies(async () => { throw failure; });
    if (mode === "source") deps.verification.fetchSchedule = async () => { throw failure; };
    await assert.rejects(draftLatestCelticsFinal(deps), error => error === failure);
  }
});

test("cancellation after commit suppresses obsolete success but preserves the committed draft", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-workflow-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const store = createCelticsDraftStore(join(directory, "drafts.json"));
  const controller = new AbortController();
  const reason = new Error("Synthetic cancellation after commit");
  const deps = dependencies(async (draft, signal) => {
    assert.equal(signal, controller.signal);
    const saved = await store.saveIfNew(draft, signal);
    controller.abort(reason);
    return saved;
  });
  await assert.rejects(draftLatestCelticsFinal(deps, controller.signal), error => error === reason);
  assert.equal((await store.list()).length, 1);
});
