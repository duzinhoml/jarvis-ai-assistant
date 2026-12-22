import test from "node:test";
import assert from "node:assert/strict";
import {
  findPreviousMeeting,
  type PreviousMeetingDependencies,
} from "../celtics/gameday/previousMeeting.js";
import { createGamedayPhotoService } from "../celtics/gameday/photos.js";
import type { GamedayDraft } from "../celtics/gameday/types.js";
const now = Date.parse("2026-12-21T18:00:00.000Z");
const b = { id: "2", displayName: "Boston Celtics", abbreviation: "BOS" },
  o = { id: "20", displayName: "Philadelphia 76ers", abbreviation: "PHI" };
const d: GamedayDraft = {
  kind: "gameday",
  id: "espn-999",
  revision: "a".repeat(64),
  createdAt: new Date(now).toISOString(),
  caption: "upcoming",
  game: {
    provider: "espn",
    gameId: "999",
    status: "scheduled",
    startsAt: "2026-12-25T00:30:00.000Z",
    homeTeam: { ...b, record: "21-8" },
    awayTeam: { ...o, record: "17-11" },
    venue: "TD Garden",
    location: "Boston, MA",
    seasonLabel: "REGULAR SEASON",
    viewingOptions: [],
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/999",
    verifiedAt: new Date(now).toISOString(),
  },
};
const final = {
  type: { name: "STATUS_FINAL", state: "post", completed: true },
  period: 4,
};
function event(id: string, date: string, opponent = o) {
  return {
    id,
    date,
    status: final,
    competitions: [
      {
        status: final,
        competitors: [
          { homeAway: "home", team: b, score: 115 },
          { homeAway: "away", team: opponent, score: 105 },
        ],
      },
    ],
  };
}
function schedule(year: number, phase: number, events: unknown[] = []) {
  return {
    team: b,
    season: { year, type: 2 },
    requestedSeason: { year, type: phase },
    events,
  };
}
function deps(
  history: Record<string, unknown>,
  board: unknown,
): PreviousMeetingDependencies {
  return {
    now: () => now,
    fetchSchedule: async () => history["2027-2"],
    fetchSeasonSchedule: async (y, p) => history[`${y}-${p}`] ?? schedule(y, p),
    fetchScoreboard: async (date) => {
      assert.equal(date, "20261031");
      return board;
    },
  };
}
test("last meeting is the latest head-to-head across competition phases, not the latest Celtics final", async () => {
  const latest = event("123", "2026-11-01T00:30Z"),
    earlier = event("122", "2026-10-01T00:30Z");
  const h = {
    "2027-2": schedule(2027, 2, [
      latest,
      event("124", "2026-12-20T00:30Z", {
        ...o,
        id: "17",
        displayName: "Brooklyn Nets",
        abbreviation: "BKN",
      }),
    ]),
    "2027-1": schedule(2027, 1, [earlier]),
    "2027-3": { team: b, events: [] },
  };
  const result = await findPreviousMeeting(
    d,
    undefined,
    deps(h, { events: [latest] }),
  );
  assert.equal(result.status, "verified");
  if (result.status === "verified") assert.equal(result.game.gameId, "123");
});
test("previous NBA season is searched when there was no current-season encounter", async () => {
  const latest = event("123", "2026-05-01T00:30Z");
  const requested: string[] = [];
  const base = deps(
    { "2027-2": schedule(2027, 2), "2026-3": schedule(2026, 3, [latest]) },
    { events: [latest] },
  );
  base.fetchScoreboard = async (date) => {
    assert.equal(date, "20260430");
    return { events: [latest] };
  };
  const fetch = base.fetchSeasonSchedule;
  base.fetchSeasonSchedule = async (y, p, s) => {
    requested.push(`${y}-${p}`);
    return fetch(y, p, s);
  };
  const result = await findPreviousMeeting(d, undefined, base);
  assert.equal(result.status, "verified");
  assert.ok(requested.includes("2026-3"));
});
test("a disagreement on the latest meeting does not fall back to an older game", async () => {
  const latest = event("123", "2026-11-01T00:30Z"),
    earlier = event("122", "2026-10-01T00:30Z");
  const bad = structuredClone(latest);
  bad.competitions[0]!.competitors[0]!.score = 114;
  assert.deepEqual(
    await findPreviousMeeting(
      d,
      undefined,
      deps(
        { "2027-2": schedule(2027, 2, [latest, earlier]) },
        { events: [bad, earlier] },
      ),
    ),
    { status: "unavailable" },
  );
});
test("missing historical phases, duplicate games and false season responses fail closed", async () => {
  const latest = event("123", "2026-11-01T00:30Z");
  for (const current of [
    schedule(2027, 2, [latest, latest]),
    schedule(2026, 2, [latest]),
  ])
    assert.deepEqual(
      await findPreviousMeeting(
        d,
        undefined,
        deps({ "2027-2": current }, { events: [latest] }),
      ),
      { status: "unavailable" },
    );
  const broken = deps(
    { "2027-2": schedule(2027, 2, [latest]) },
    { events: [latest] },
  );
  broken.fetchSeasonSchedule = async () => {
    throw new Error("offline");
  };
  assert.deepEqual(await findPreviousMeeting(d, undefined, broken), {
    status: "unavailable",
  });
});
test("no prior meeting or unavailable archive never triggers a recent-photo fallback", async () => {
  assert.deepEqual(
    await findPreviousMeeting(
      d,
      undefined,
      deps({ "2027-2": schedule(2027, 2) }, { events: [] }),
    ),
    { status: "not_found" },
  );
  let fetched = 0;
  const source = createGamedayPhotoService({
    getDraft: async () => d,
    findMeeting: async () => ({ status: "not_found" }),
    fetchPhotosInWindow: async () => {
      fetched++;
      return { status: "available", photos: [] };
    },
    now: () => now,
  });
  assert.deepEqual(await source.findForDraft(d.id), {
    status: "available",
    matches: [],
    previousMeeting: null,
  });
  assert.equal(fetched, 0);
  await assert.rejects(
    findPreviousMeeting(d, AbortSignal.abort(), deps({}, {})),
    { name: "AbortError" },
  );
});
