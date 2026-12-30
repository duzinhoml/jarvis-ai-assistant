import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFileSync } from "node:fs";
import { deriveFinalCaptionContext } from "../celtics/captionContext.js";
import {
  buildCelticsFinalScoreCaption,
  buildLegacyCelticsFinalScoreCaption,
} from "../celtics/caption.js";
import { parseStoredCelticsDraft } from "../celtics/draftValidation.js";
import { buildVerifiedCelticsGame } from "../celtics/verification.js";
import { parseEspnFinalScheduleEvent } from "../celtics/validation.js";
import { createCelticsDraftStore } from "../celtics/store.js";
import { draftLatestCelticsFinal } from "../celtics/workflow.js";
import {
  buildGamedayCaption,
  createGamedayService,
} from "../celtics/gameday/service.js";
import { verifyGameday } from "../celtics/gameday/verification.js";
const now = Date.parse("2026-12-22T12:00:00.000Z");
function event(id: number, win = true, season = 2) {
  const status = {
    period: 4,
    type: { name: "STATUS_FINAL", state: "post", completed: true },
  };
  return {
    id: String(id),
    date: `2026-12-${String(id).padStart(2, "0")}T00:00Z`,
    status,
    seasonType: { type: season },
    competitions: [
      {
        status,
        competitors: [
          {
            homeAway: "home",
            team: {
              id: "2",
              displayName: "Boston Celtics",
              abbreviation: "BOS",
            },
            score: win ? 115 : 99,
            leaders: [] as any[],
          },
          {
            homeAway: "away",
            team: {
              id: "17",
              displayName: "Brooklyn Nets",
              abbreviation: "BKN",
            },
            score: 105,
            leaders: [] as any[],
          },
        ],
      },
    ],
  };
}
const schedule = (events: ReturnType<typeof event>[]) => ({
  team: { id: "2", abbreviation: "BOS" },
  season: { year: 2027, type: 2 },
  events,
});
function game(raw: ReturnType<typeof event>) {
  const c = parseEspnFinalScheduleEvent(raw)!;
  return buildVerifiedCelticsGame(c, c, new Date(now).toISOString())!;
}
function points(
  raw: ReturnType<typeof event>,
  name = "Synthetic Boston Player",
  value = 32,
  team = 0,
) {
  raw.competitions[0]!.competitors[team]!.leaders = [
    {
      name: "points",
      leaders: [
        {
          value,
          displayValue: String(value),
          athlete: {
            id: team === 0 ? "123" : "456",
            fullName: name,
            team: { id: team === 0 ? "2" : "17" },
          },
        },
      ],
    },
  ];
  return raw;
}
for (const count of [2, 3, 6])
  test(`a win derives ${count} consecutive wins from game results, regardless of event order`, () => {
    const rows = [
      event(1, false),
      ...Array.from({ length: count }, (_, i) => event(i + 2)),
    ];
    const target = rows.at(-1)!;
    const ctx = deriveFinalCaptionContext(
      schedule([...rows].reverse()),
      { events: [target] },
      game(target),
    );
    assert.equal(ctx.winStreak, count);
    const caption = buildCelticsFinalScoreCaption(game(target), ctx);
    assert.equal(
      caption.includes(`That's ${count} straight for Boston.`),
      count >= 3,
    );
  });
for (const count of [4, 5, 7])
  test(`a loss derives the ended ${count}-game streak and applies the five-win threshold`, () => {
    const rows = [
      event(1, false),
      ...Array.from({ length: count }, (_, i) => event(i + 2)),
      event(count + 2, false),
    ];
    const target = rows.at(-1)!;
    const ctx = deriveFinalCaptionContext(
      schedule(rows),
      { events: [target] },
      game(target),
    );
    assert.equal(ctx.previousWinStreak, count);
    assert.equal(
      buildCelticsFinalScoreCaption(game(target), ctx).includes(
        `The ${count}-game win streak comes to an end.`,
      ),
      count >= 5,
    );
  });
test("Boston points leader is read from points, never opponent leaders or the rating statistic", () => {
  const raw = points(event(20));
  points(raw, "Opponent scorer", 80, 1);
  raw.competitions[0]!.competitors[0]!.leaders.push({
    name: "rating",
    leaders: [{ value: 99, athlete: { fullName: "Wrong rating leader" } }],
  });
  const ctx = deriveFinalCaptionContext(
    schedule([event(19, false), raw]),
    { events: [raw] },
    game(raw),
  );
  assert.deepEqual(ctx.topPerformer, {
    name: "Synthetic Boston Player",
    points: 32,
  });
  assert.match(
    buildCelticsFinalScoreCaption(game(raw), ctx),
    /Synthetic Boston Player led the way with 32 points\./,
  );
});
test("loss scorer sentence uses the requested wording", () => {
  const raw = points(event(20, false), "Synthetic Boston Player", 29);
  const ctx = deriveFinalCaptionContext(
    schedule([event(19, false), raw]),
    { events: [raw] },
    game(raw),
  );
  assert.match(
    buildCelticsFinalScoreCaption(game(raw), ctx),
    /Synthetic Boston Player finished with 29 points in the loss\./,
  );
});
test("missing and malformed player data are omitted without undefined or extra paragraphs", () => {
  for (const corrupt of ["missing", "points", "team", "display"]) {
    const raw = event(20);
    if (corrupt !== "missing") points(raw);
    if (corrupt === "points")
      raw.competitions[0]!.competitors[0]!.leaders[0].leaders[0].value = 999;
    if (corrupt === "team")
      raw.competitions[0]!.competitors[0]!.leaders[0].leaders[0].athlete.team.id =
        "17";
    if (corrupt === "display")
      raw.competitions[0]!.competitors[0]!.leaders[0].leaders[0].displayValue =
        "999";
    const ctx = deriveFinalCaptionContext(
      schedule([raw]),
      { events: [raw] },
      game(raw),
    );
    assert.equal(ctx.topPerformer, undefined);
    const caption = buildCelticsFinalScoreCaption(game(raw), ctx);
    assert.doesNotMatch(caption, /undefined|NaN|led the way|\n\n\n/);
  }
});
test("conflicting source leaders are not reported", () => {
  const a = points(event(20)),
    b = points(structuredClone(a), "Another Boston Player", 35);
  assert.equal(
    deriveFinalCaptionContext(schedule([a]), { events: [b] }, game(a))
      .topPerformer,
    undefined,
  );
});
test("missing scoreboard leader data can use the matching final schedule's team leader", () => {
  const a = points(event(20)),
    b = structuredClone(a);
  b.competitions[0]!.competitors[0]!.leaders = [];
  assert.equal(
    deriveFinalCaptionContext(schedule([a]), { events: [b] }, game(a))
      .topPerformer?.points,
    32,
  );
});
test("a different scoreboard game cannot enrich a caption", () => {
  const a = points(event(20));
  assert.deepEqual(
    deriveFinalCaptionContext(schedule([a]), { events: [event(19)] }, game(a)),
    {},
  );
});
test("incomplete intervening games and duplicate history suppress a streak claim", () => {
  const rows = [event(16, false), event(17), event(18), event(19), event(20)];
  const incomplete = structuredClone(rows);
  incomplete[2]!.competitions[0]!.status.type = {
    name: "STATUS_IN_PROGRESS",
    state: "in",
    completed: false,
  };
  for (const list of [incomplete, [...rows, rows[2]!]])
    assert.equal(
      deriveFinalCaptionContext(
        schedule(list),
        { events: [rows.at(-1)] },
        game(rows.at(-1)!),
      ).winStreak,
      undefined,
    );
});
test("preseason wins never inflate a regular-season streak", () => {
  const rows = [
    event(16, true, 1),
    event(17, true, 1),
    event(18, false),
    event(19),
    event(20),
  ];
  assert.equal(
    deriveFinalCaptionContext(
      schedule(rows),
      { events: [rows.at(-1)] },
      game(rows.at(-1)!),
    ).winStreak,
    2,
  );
});
test("unidentified truncated all-wins history does not claim an exact streak", () => {
  const s = schedule([event(18), event(19), event(20)]);
  const { season, ...partial } = s;
  assert.equal(
    deriveFinalCaptionContext(partial, { events: [event(20)] }, game(event(20)))
      .winStreak,
    undefined,
  );
});
test("the final-score workflow carries source-derived context through validation and storage", async () => {
  const dir = await mkdtemp(join(tmpdir(), "caption-facts-"));
  try {
    const rows = [
      event(16, false),
      event(17),
      event(18),
      event(19),
      points(event(20)),
    ];
    const store = createCelticsDraftStore(join(dir, "drafts.json"));
    const result = await draftLatestCelticsFinal({
      verification: {
        fetchSchedule: async () => schedule(rows),
        fetchScoreboard: async () => ({ events: [rows.at(-1)] }),
        now: () => now,
      },
      saveDraft: store.saveIfNew,
    });
    assert.equal(result.status, "created");
    const saved = (await store.list())[0]!;
    assert.equal(saved.captionContext?.winStreak, 4);
    assert.match(saved.caption, /That's 4 straight/);
    assert.match(saved.caption, /32 points/);
    assert.ok(parseStoredCelticsDraft(saved));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
test("old drafts keep their original caption and arbitrary captions are still rejected", () => {
  const g = game(event(20)),
    created = new Date(now).toISOString();
  const old = {
    id: `espn-${g.gameId}`,
    game: g,
    createdAt: created,
    caption: buildLegacyCelticsFinalScoreCaption(g),
  };
  assert.deepEqual(parseStoredCelticsDraft(old), old);
  assert.equal(
    parseStoredCelticsDraft({ ...old, caption: "Arbitrary unverified text" }),
    null,
  );
  assert.equal(
    parseStoredCelticsDraft({
      ...old,
      captionContext: { topPerformer: { name: "Invalid", points: 999 } },
    }),
    null,
  );
});
const fixture = () =>
  JSON.parse(
    readFileSync(new URL("./fixtures/gameday.json", import.meta.url), "utf8"),
  );
function gameday() {
  const f = fixture();
  return verifyGameday(
    f.schedule.events[0],
    f.scoreboard,
    Date.parse("2026-12-21T18:00:00.000Z"),
  )!;
}
test("home Gameday uses parquet, icons and direct channels without the old boilerplate", () => {
  const g = gameday(),
    caption = buildGamedayCaption(g);
  assert.match(caption, /Back on the parquet tonight\./);
  assert.match(caption, /Who's taking this one\?/);
  assert.match(caption, /🏀 Wednesday, December 23, 2026/);
  assert.match(caption, /📍 TD Garden · Boston, MA/);
  assert.match(caption, /🕤 Tipoff: 7:30 PM ET/);
  assert.match(caption, /📺 /);
  assert.doesNotMatch(
    caption,
    /REGULAR SEASON|Viewing options listed|Check regional|No viewing information|\n\n\n/,
  );
  assert.ok(caption.endsWith("#DifferentHere #Celtics #BleedGreen"));
});
test("road Gameday with three wins asks for a fourth and omits an absent viewing line", () => {
  const g = gameday();
  [g.homeTeam, g.awayTeam] = [g.awayTeam, g.homeTeam];
  g.winStreak = 3;
  g.viewingOptions = [];
  const caption = buildGamedayCaption(g);
  assert.match(caption, /Celtics \(21-8\) AT Trail Blazers/);
  assert.match(caption, /3-game win streak on the road tonight/);
  assert.match(caption, /Can the C's make it 4 straight\?/);
  assert.doesNotMatch(caption, /📺|Viewing|undefined|\n\n\n/);
});
test("a home streak uses back home; subthreshold and unknown streaks use the normal question", () => {
  const g = gameday();
  g.winStreak = 5;
  assert.match(buildGamedayCaption(g), /5-game win streak back home/);
  g.winStreak = 2;
  assert.match(buildGamedayCaption(g), /Who's taking this one/);
  [g.homeTeam, g.awayTeam] = [g.awayTeam, g.homeTeam];
  assert.match(buildGamedayCaption(g), /Boston is back on the road tonight\./);
});
test("Playoffs and explicitly labelled NBA Cup games retain their special event label", () => {
  const g = gameday();
  g.seasonLabel = "PLAYOFFS";
  assert.match(buildGamedayCaption(g), /PLAYOFFS/);
  g.seasonLabel = "REGULAR SEASON";
  g.specialEvent = "NBA CUP";
  assert.match(buildGamedayCaption(g), /NBA CUP/);
  g.specialEvent = undefined as never;
  g.seasonLabel = "PRESEASON";
  assert.doesNotMatch(buildGamedayCaption(g), /PRESEASON/);
});
test("Gameday service derives the pregame streak and Cup context from the existing feeds", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gameday-caption-"));
  try {
    const f = fixture();
    f.schedule.season = { year: 2027, type: 2 };
    f.schedule.events.push(event(16, false), event(17), event(18), event(19));
    f.schedule.events[0].competitions[0].notes = [
      { headline: "Emirates NBA Cup Quarterfinal" },
    ];
    const service = createGamedayService(join(dir, "drafts.json"), {
      fetchSchedule: async () => f.schedule,
      fetchScoreboard: async () => f.scoreboard,
      now: () => Date.parse("2026-12-21T18:00:00.000Z"),
    });
    const r = await service.verify();
    assert.equal(r.status, "verified");
    if (r.status === "verified") {
      assert.equal(r.draft.game.winStreak, 3);
      assert.equal(r.draft.game.seasonLabel, "REGULAR SEASON");
      assert.match(r.draft.caption, /NBA CUP/);
      assert.match(r.draft.caption, /Can the C's make it 4 straight/);
      const fresh = createGamedayService(join(dir, "drafts.json"));
      assert.equal((await fresh.getById(r.draft.id))?.game.winStreak, 3);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("season-opening wins are counted only with identified full-season data", () => {
  const rows = [event(18), event(19), event(20)];
  assert.equal(
    deriveFinalCaptionContext(
      schedule(rows),
      { events: [rows[2]] },
      game(rows[2]!),
    ).winStreak,
    3,
  );
});
test("an unclassified intervening season event suppresses the streak instead of skipping a potential loss", () => {
  const rows = [event(16, false), event(17), event(18), event(19), event(20)];
  delete (rows[2] as any).seasonType;
  assert.equal(
    deriveFinalCaptionContext(
      schedule(rows),
      { events: [rows[4]] },
      game(rows[4]!),
    ).winStreak,
    undefined,
  );
});
test("postponed games do not break an otherwise confirmed winning run", () => {
  const rows = [event(16, false), event(17), event(18), event(19), event(20)];
  rows[2]!.competitions[0]!.status.type = {
    name: "STATUS_POSTPONED",
    state: "pre",
    completed: false,
  };
  assert.equal(
    deriveFinalCaptionContext(
      schedule(rows),
      { events: [rows[4]] },
      game(rows[4]!),
    ).winStreak,
    3,
  );
});
