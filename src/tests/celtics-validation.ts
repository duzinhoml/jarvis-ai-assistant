import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEspnFinalOvertimePeriods } from "../celtics/validation.js";
import { parseScoreValue, parseEspnScore, parseEspnCompetitor, parseEspnMatchup, isCelticsMatchup, isEspnFinalStatus, parseEspnFinalCompetition, parseEspnGameDate, parseEspnFinalScheduleEvent, readEspnCelticsScheduleEvents, classifyEspnStatus, classifyEspnScheduleEvent, parseEspnFinalScoreboardEvent } from "../celtics/validation.js";

test("final overtime parsing distinguishes regulation, OT, and multiple overtimes", () => {
  const type = { name: "STATUS_FINAL", state: "post", completed: true };
  for (const [period, expected] of [[4, 0], [5, 1], [6, 2], [7, 3]]) {
    assert.equal(parseEspnFinalOvertimePeriods({ type, period }), expected);
  }
});

test("final overtime parsing rejects missing, malformed, and nonfinal periods", () => {
  const type = { name: "STATUS_FINAL", state: "post", completed: true };
  for (const input of [null, [], {}, { type }, { period: 5 },
    { type: { name: "STATUS_IN_PROGRESS", state: "in", completed: false }, period: 5 },
    { type: { ...type, completed: false }, period: 5 }]) {
    assert.equal(parseEspnFinalOvertimePeriods(input), null);
  }
  for (const period of [undefined, null, "4", "5", false, 0, -1, 3, 4.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(parseEspnFinalOvertimePeriods({ type, period }), null);
  }
});

test("schedule event classification reads the single competition status", () => {
  assert.equal(classifyEspnScheduleEvent({ competitions: [{ status: { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } } }] }), "final");
  assert.equal(classifyEspnScheduleEvent({ competitions: [{ status: { type: { name: "STATUS_SCHEDULED", state: "pre", completed: false } } }] }), "not_final");
  for (const input of [null, [], {}, { competitions: [] }, { competitions: [null] },
    { competitions: [{}, {}] }, { competitions: [{}] }, { competitions: [{ status: null }] }]) {
    assert.equal(classifyEspnScheduleEvent(input), "invalid");
  }
});

test("status classification separates explicitly final games from unfinished games", () => {
  assert.equal(classifyEspnStatus({ period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } }), "final");
  for (const [name, state] of [["STATUS_SCHEDULED", "pre"], ["STATUS_IN_PROGRESS", "in"], ["STATUS_POSTPONED", "pre"]]) {
    assert.equal(classifyEspnStatus({ type: { name, state, completed: false } }), "not_final");
  }
});

test("status classification never treats contradictory or incomplete data as a finished game", () => {
  for (const input of [null, {}, { type: null }, { type: {} },
    { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: false } },
    { period: 4, type: { name: "STATUS_FINAL", state: "pre", completed: false } },
    { type: { name: "STATUS_SCHEDULED", state: "pre", completed: true } },
    { period: 4, type: { name: "STATUS_FINAL", state: "in", completed: true } },
    { type: { name: "STATUS_IN_PROGRESS", state: "in", completed: "false" } }]) {
    assert.equal(classifyEspnStatus(input), "invalid");
  }
});

test("Celtics schedules return a new flat events array and permit an empty schedule", () => {
  const events = [{ id: "synthetic-event" }];
  const result = readEspnCelticsScheduleEvents({ team: { id: "2", abbreviation: "BOS" }, events });
  assert.deepEqual(result, events);
  assert.notEqual(result, events);
  result!.push({ id: "another-event" });
  assert.equal(events.length, 1);
  assert.deepEqual(readEspnCelticsScheduleEvents({ team: { id: "2", abbreviation: "BOS" }, events: [] }), []);
});

test("Celtics schedules reject malformed roots, wrong teams, and non-array events", () => {
  for (const input of [null, [], {}, { team: null, events: [] }, { team: [], events: [] },
    { team: { id: 2, abbreviation: "BOS" }, events: [] },
    { team: { id: "17", abbreviation: "BKN" }, events: [] },
    { team: { id: "2", abbreviation: "BKN" }, events: [] },
    { team: { id: "2", abbreviation: "BOS" }, events: {} },
    { team: { id: "2", abbreviation: "BOS" } }]) {
    assert.equal(readEspnCelticsScheduleEvents(input), null);
  }
});

test("ESPN game dates normalize observed UTC minute timestamps", () => {
  assert.equal(parseEspnGameDate("2026-12-13T20:00Z"), "2026-12-13T20:00:00.000Z");
  assert.equal(parseEspnGameDate("2028-02-29T00:00Z"), "2028-02-29T00:00:00.000Z");
});

test("ESPN game dates reject impossible dates and unexpected or ambiguous formats", () => {
  for (const input of [null, 42, {}, "", "2026-02-30T20:00Z", "2026-02-29T20:00Z", "2026-13-13T20:00Z",
    "2026-12-13T24:00Z", "2026-12-13T20:60Z", "2026-12-13", "2026-12-13T20:00",
    "2026-12-13T20:00-05:00", "2026-12-13T20:00:00.000Z", "2026-12-13T20:00Z\n"]) {
    assert.equal(parseEspnGameDate(input), null);
  }
});

test("final status requires consistent explicit final, postgame, and completion fields", () => {
  assert.equal(isEspnFinalStatus({ period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } }), true);
  assert.equal(isEspnFinalStatus({ period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true, detail: "Final/OT" } }), true);
});

test("final status rejects malformed, live, postponed, and contradictory statuses", () => {
  for (const input of [null, [], {}, { type: null }, { type: [] }, { type: {} },
    { period: 4, type: { name: "STATUS_FINAL", state: "post" } },
    { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: "true" } },
    { period: 4, type: { name: "STATUS_FINAL", state: "in", completed: true } },
    { type: { name: "STATUS_IN_PROGRESS", state: "in", completed: false } },
    { type: { name: "STATUS_SCHEDULED", state: "pre", completed: false } },
    { type: { name: "STATUS_POSTPONED", state: "post", completed: true } }]) {
    assert.equal(isEspnFinalStatus(input), false);
  }
});

const home = { homeAway: "home", team: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN" }, score: "105" };
const away = { homeAway: "away", team: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS" }, score: "115" };

test("scoreboard candidates require final status on both the event and competition", () => {
  const final = { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } };
  const live = { type: { name: "STATUS_IN_PROGRESS", state: "in", completed: false } };
  const event = { id: "401910098", date: "2026-12-13T20:00Z", status: final,
    competitions: [{ status: final, competitors: [home, away] }] };
  assert.deepEqual(parseEspnFinalScoreboardEvent(event), parseEspnFinalScheduleEvent(event));
  assert.equal(parseEspnFinalScoreboardEvent({ ...event, status: live }), null);
  assert.equal(parseEspnFinalScoreboardEvent({ ...event, competitions: [{ status: live, competitors: [home, away] }] }), null);
  const { status: _status, ...missingStatus } = event;
  assert.equal(parseEspnFinalScoreboardEvent(missingStatus), null);
});

test("schedule events produce normalized final-game candidates", () => {
  const event = {
    id: "401910098", date: "2026-12-13T20:00Z",
    competitions: [{ status: { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } }, competitors: [home, away] }],
  };
  assert.deepEqual(parseEspnFinalScheduleEvent(event), {
    gameId: event.id, startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
    homeTeam: parseEspnCompetitor(home), awayTeam: parseEspnCompetitor(away),
  });
});

test("schedule events reject malformed metadata and missing or ambiguous competitions", () => {
  const competition = { status: { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } }, competitors: [home, away] };
  const valid = { id: "401910098", date: "2026-12-13T20:00Z", competitions: [competition] };
  for (const input of [null, [], {}, { ...valid, id: 123 }, { ...valid, id: "" }, { ...valid, id: "invalid" },
    { ...valid, date: "2026-02-30T20:00Z" }, { ...valid, competitions: [] },
    { ...valid, competitions: [competition, competition] }, { ...valid, competitions: [null] },
    { ...valid, competitions: [{ ...competition, status: { type: { name: "STATUS_SCHEDULED", state: "pre", completed: false } } }] }]) {
    assert.equal(parseEspnFinalScheduleEvent(input), null);
  }
});

test("final competition combines status, Boston identity, and score validation", () => {
  const status = { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } };
  assert.deepEqual(parseEspnFinalCompetition({ status, competitors: [home, away] }), { ...parseEspnMatchup([home, away]), overtimePeriods: 0 });
  const bostonHome = { ...away, homeAway: "home", score: "99" };
  const opponentAway = { ...home, homeAway: "away", score: "105" };
  assert.deepEqual(parseEspnFinalCompetition({ status, competitors: [opponentAway, bostonHome] }), { ...parseEspnMatchup([bostonHome, opponentAway]), overtimePeriods: 0 });
});

test("final competition rejects tied, nonfinal, malformed, and unrelated games", () => {
  const status = { period: 4, type: { name: "STATUS_FINAL", state: "post", completed: true } };
  for (const input of [null, [], {}, { competitors: [home, away] },
    { status: { type: { name: "STATUS_IN_PROGRESS", state: "in", completed: false } }, competitors: [home, away] },
    { status, competitors: [home, { ...away, score: home.score }] },
    { status, competitors: [home, { ...away, team: { id: "18", displayName: "New York Knicks", abbreviation: "NYK" } }] },
    { status, competitors: [home] }]) {
    assert.equal(parseEspnFinalCompetition(input), null);
  }
});

test("Celtics identity accepts Boston at home or away", () => {
  const boston = parseEspnCompetitor(away)!;
  const opponent = parseEspnCompetitor(home)!;
  assert.equal(isCelticsMatchup({ homeTeam: boston, awayTeam: opponent }), true);
  assert.equal(isCelticsMatchup({ homeTeam: opponent, awayTeam: boston }), true);
});

test("Celtics identity rejects neither, both, and contradictory ID/abbreviation combinations", () => {
  const boston = parseEspnCompetitor(away)!;
  const opponent = parseEspnCompetitor(home)!;
  assert.equal(isCelticsMatchup({ homeTeam: opponent, awayTeam: { ...opponent, id: "18" } }), false);
  assert.equal(isCelticsMatchup({ homeTeam: boston, awayTeam: boston }), false);
  for (const inconsistent of [{ ...boston, abbreviation: "BKN" }, { ...opponent, abbreviation: "BOS" }]) {
    assert.equal(isCelticsMatchup({ homeTeam: inconsistent, awayTeam: opponent }), false);
    assert.equal(isCelticsMatchup({ homeTeam: opponent, awayTeam: inconsistent }), false);
  }
});

test("matchups preserve home/away placement regardless of competitor order", () => {
  const expected = { homeTeam: parseEspnCompetitor(home), awayTeam: parseEspnCompetitor(away) };
  assert.deepEqual(parseEspnMatchup([home, away]), expected);
  assert.deepEqual(parseEspnMatchup([away, home]), expected);
});

test("matchups reject missing, duplicate, and invalid placements or team identities", () => {
  for (const input of [null, {}, [], [home], [home, away, home], [null, away],
    [home, { ...away, homeAway: "home" }], [{ ...home, homeAway: "away" }, away],
    [home, { ...away, homeAway: "neutral" }], [home, { team: away.team, score: "115" }],
    [home, { ...away, team: { ...away.team, id: home.team.id } }]]) {
    assert.equal(parseEspnMatchup(input), null);
  }
});

test("competitors normalize team identity and both ESPN score formats without mutating input", () => {
  for (const score of ["115", { value: 115, displayValue: "115" }]) {
    const input = { team: { id: "2", displayName: " Boston Celtics ", abbreviation: "BOS" }, score };
    assert.deepEqual(parseEspnCompetitor(input), { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 });
    assert.equal(input.team.displayName, " Boston Celtics ");
  }
});

test("competitors reject malformed identities and invalid scores safely", () => {
  const team = { id: "2", displayName: "Boston Celtics", abbreviation: "BOS" };
  for (const input of [null, [], {}, { team }, { team: null, score: "115" },
    ...[{ ...team, id: 2 }, { ...team, id: "" }, { ...team, displayName: false },
      { ...team, displayName: " " }, { ...team, abbreviation: "bos" }, { id: "2" }]
      .map(team => ({ team, score: "115" })),
    { team, score: { value: 115, displayValue: "105" } }]) {
    assert.equal(parseEspnCompetitor(input), null);
  }
});

test("ESPN scores accept primitive values and matching schedule score objects", () => {
  assert.equal(parseEspnScore("115"), 115);
  assert.equal(parseEspnScore(105), 105);
  assert.equal(parseEspnScore({ value: 115, displayValue: "115" }), 115);
  assert.equal(parseEspnScore({ value: 0, displayValue: "0" }), 0);
});

test("ESPN scores reject inconsistent, incomplete, and invalid objects", () => {
  for (const input of [null, [], {}, { value: 115 }, { displayValue: "115" },
    { value: 115, displayValue: "105" }, { value: 115.5, displayValue: "115" },
    { value: 115, displayValue: " 115 " }, { value: null, displayValue: "0" }]) {
    assert.equal(parseEspnScore(input), null);
  }
});

test("score values accept nonnegative safe integers and digit-only strings including zero", () => {
  for (const [input, expected] of [[115, 115], ["105", 105], [0, 0], ["0", 0],
    ["00115", 115], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]] as const) {
    assert.equal(parseScoreValue(input), expected);
  }
});

test("score values reject ambiguous strings, invalid numbers, and wrong types", () => {
  for (const input of [null, undefined, false, [], {}, "", " 115 ", "115.5", "1e2", "+115", "-1",
    "115\n", -1, 115.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "9007199254740992"]) {
    assert.equal(parseScoreValue(input), null);
  }
});

test("scoreboard final periods must agree at event and competition level", () => {
  const final = (period: number) => ({ period, type: { name: "STATUS_FINAL", state: "post", completed: true } });
  for (const period of [4, 5, 6]) {
    const event = { id: "123", date: "2026-12-13T20:00Z", status: final(period),
      competitions: [{ status: final(period), competitors: [home, away] }] };
    assert.equal(parseEspnFinalScoreboardEvent(event)?.overtimePeriods, period - 4);
    assert.equal(parseEspnFinalScoreboardEvent({ ...event, status: final(period + 1) }), null);
    assert.equal(parseEspnFinalScoreboardEvent({ ...event, status: { type: final(period).type } }), null);
    assert.equal(parseEspnFinalScoreboardEvent({ ...event, competitions: [{ status: { type: final(period).type }, competitors: [home, away] }] }), null);
  }
});
