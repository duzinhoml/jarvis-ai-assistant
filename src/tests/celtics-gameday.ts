import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  selectNextGameday,
  verifyGameday,
  easternScoreboardDate,
} from "../celtics/gameday/verification.js";
import {
  createGamedayService,
  buildGamedayCaption,
} from "../celtics/gameday/service.js";
import { gamedayText } from "../celtics/gameday/render.js";
import {
  parseGamedayDraft,
  parseGamedayGame,
} from "../celtics/gameday/validation.js";
import {
  matchGamedayPhotos,
  createGamedayPhotoService,
} from "../celtics/gameday/photos.js";
const raw = JSON.parse(
  await readFile(new URL("./fixtures/gameday.json", import.meta.url), "utf8"),
);
const fixture = () => structuredClone(raw);
const now = Date.parse("2026-12-21T18:00:00.000Z");
const verified = () => {
  const f = fixture();
  return verifyGameday(f.schedule.events[0], f.scoreboard, now)!;
};
const draft = () => ({
  kind: "gameday" as const,
  id: "espn-401910175",
  revision: "a".repeat(64),
  game: verified(),
  caption: buildGamedayCaption(verified()),
  createdAt: new Date(now).toISOString(),
});
test("next matchup agrees across schedule and scoreboard with total records and ET date", () => {
  const f = fixture();
  const next = selectNextGameday(f.schedule, now);
  assert.equal(next?.id, "401910175");
  const g = verifyGameday(next, f.scoreboard, now)!;
  assert.ok(g);
  assert.equal(g.homeTeam.record, "21-8");
  assert.equal(g.awayTeam.record, "17-11");
  assert.equal(g.venue, "TD Garden");
  assert.equal(easternScoreboardDate(g.startsAt), "20261223");
  assert.equal(easternScoreboardDate("2026-07-01T01:00:00Z"), "20260630");
  assert.ok(parseGamedayDraft(draft()));
});
for (const [name, change] of Object.entries({
  "missing overall record": (f: any): any =>
    delete f.scoreboard.events[0].competitions[0].competitors[0].records,
  "duplicate overall record": (f: any): any =>
    f.scoreboard.events[0].competitions[0].competitors[0].records.push({
      type: "total",
      summary: "1-0",
    }),
  "home/away mismatch": (f: any): any =>
    f.scoreboard.events[0].competitions[0].competitors
      .reverse()
      .forEach((c: any, i: number) => (c.homeAway = i === 0 ? "home" : "away")),
  "venue disagreement": (f: any): any =>
    (f.scoreboard.events[0].competitions[0].venue.fullName = "Another arena"),
  "missing venue": (f: any): any =>
    delete f.schedule.events[0].competitions[0].venue,
  "unknown tipoff": (f: any): any =>
    (f.scoreboard.events[0].competitions[0].timeValid = false),
  "neutral site": (f: any): any =>
    (f.scoreboard.events[0].competitions[0].neutralSite = true),
  "time disagreement": (f: any): any =>
    (f.scoreboard.events[0].date = "2026-12-24T01:00Z"),
  "duplicate game": (f: any): any =>
    f.scoreboard.events.push(f.scoreboard.events[0]),
  "started game": (f: any): any =>
    (f.scoreboard.events[0].status.type = {
      name: "STATUS_IN_PROGRESS",
      state: "in",
      completed: false,
    }),
  "final game": (f: any): any =>
    (f.scoreboard.events[0].status.type = {
      name: "STATUS_FINAL",
      state: "post",
      completed: true,
    }),
  "postponed game": (f: any): any =>
    (f.scoreboard.events[0].status.type = {
      name: "STATUS_POSTPONED",
      state: "pre",
      completed: false,
    }),
}))
  test(`Gameday refuses ${name}`, () => {
    const f = fixture();
    change(f);
    assert.equal(verifyGameday(f.schedule.events[0], f.scoreboard, now), null);
  });
test("selection never substitutes a later game for an incomplete next game", () => {
  const f = fixture(),
    next = f.schedule.events[0];
  delete next.competitions[0].venue;
  const later = structuredClone(next);
  later.id = "999";
  later.date = "2026-12-27T00:00Z";
  f.schedule.events.push(later);
  assert.equal(selectNextGameday(f.schedule, now)?.id, next.id);
  assert.equal(verifyGameday(next, f.scoreboard, now), null);
  f.schedule.events.push(structuredClone(next));
  assert.equal(selectNextGameday(f.schedule, now), null);
});
test("noncanonical dates, expired games and invalid drafts are refused", () => {
  const missing = fixture();
  delete missing.schedule.events[0].date;
  assert.equal(selectNextGameday(missing.schedule, now), null);
  const f = fixture();
  f.schedule.events[0].date = "2026-02-30T00:30Z";
  assert.equal(selectNextGameday(f.schedule, Date.parse("2026-01-01")), null);
  assert.equal(
    verifyGameday(
      raw.schedule.events[0],
      raw.scoreboard,
      Date.parse("2026-12-25"),
    ),
    null,
  );
  assert.equal(
    parseGamedayGame({
      ...verified(),
      homeTeam: { ...verified().homeTeam, record: "unknown" },
    }),
    null,
  );
  assert.equal(parseGamedayDraft({ ...draft(), id: "espn-1" }), null);
});
test("Boston remains first, home VS and away AT; viewing options only enter caption", () => {
  const d = draft(),
    text = gamedayText(d);
  assert.equal(text.nickname, "TRAIL BLAZERS");
  assert.equal(text.side, "VS");
  assert.equal(text.date, "DEC 23, 2026");
  assert.equal(text.time, "7:30 PM ET");
  assert.equal(text.bostonRecord, "21-8");
  assert.ok(!JSON.stringify(text).includes("League Pass"));
  assert.match(d.caption, /Celtics \(21-8\) VS Trail Blazers \(17-11\)/);
  assert.match(d.caption, /📺 /);
  assert.ok(!d.caption.includes("Check regional availability"));
  assert.ok(!d.caption.includes(d.game.sourceUrl));
  [d.game.homeTeam, d.game.awayTeam] = [d.game.awayTeam, d.game.homeTeam];
  assert.equal(gamedayText(d).side, "AT");
  assert.equal(gamedayText(d).bostonRecord, "21-8");
  assert.match(buildGamedayCaption(d.game), /Celtics \(21-8\) AT/);
});
test("reverification deduplicates, preserves creation time, and detects changed records", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "gameday-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const f = fixture();
  let date = now;
  let queried = "";
  const service = createGamedayService(join(root, "drafts.json"), {
    fetchSchedule: async () => f.schedule,
    fetchScoreboard: async (d) => {
      queried = d;
      return f.scoreboard;
    },
    now: () => date,
  });
  const first = await service.verify();
  assert.equal(first.status, "verified");
  if (first.status !== "verified") return;
  date += 1000;
  const again = await service.verify();
  assert.equal(again.status, "verified");
  if (again.status !== "verified") return;
  assert.equal(queried, "20261223");
  assert.equal(again.draft.createdAt, first.draft.createdAt);
  assert.equal(again.draft.revision, first.draft.revision);
  assert.equal((await service.list()).length, 1);
  f.scoreboard.events[0].competitions[0].competitors.find(
    (c: any) => c.team.id === "2",
  ).records[0].summary = "22-8";
  assert.equal(
    (await service.confirm(first.draft.id, first.draft.revision)).status,
    "changed",
  );
  assert.equal((await service.list()).length, 1);
  await assert.rejects(service.verify(AbortSignal.abort()), {
    name: "AbortError",
  });
  assert.equal((await service.list()).length, 1);
  await writeFile(join(root, "drafts.json"), "broken storage");
  await assert.rejects(service.verify());
  assert.equal(
    await readFile(join(root, "drafts.json"), "utf8"),
    "broken storage",
  );
});
test("Gameday photos come from the previous encounter, including captionless game photos, never recent unrelated posts", async () => {
  const d = draft();
  const meeting = {
    provider: "espn" as const,
    gameId: "123",
    status: "final" as const,
    startsAt: "2026-11-01T00:30:00.000Z",
    homeTeam: {
      id: "2",
      displayName: "Boston Celtics",
      abbreviation: "BOS",
      score: 115,
    },
    awayTeam: {
      id: "22",
      displayName: "Portland Trail Blazers",
      abbreviation: "POR",
      score: 105,
    },
    overtimePeriods: 0,
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/123",
    verifiedAt: new Date(now).toISOString(),
  };
  const p = {
    id: "1",
    postId: "1",
    imageUrl: "https://example.cdninstagram.com/photo.jpg",
    sourceUrl: "https://www.instagram.com/p/Example/",
    postedAt: "2026-11-01T02:00:00.000Z",
    caption: "Trail Blazers",
  };
  const photos = [
    p,
    { ...p, id: "2", caption: "Game photos" },
    { ...p, id: "3", postedAt: new Date(now - 1000).toISOString() },
    { ...p, id: "4", postedAt: "2026-10-01T00:00:00.000Z" },
    p,
  ];
  assert.deepEqual(
    matchGamedayPhotos(photos, d, meeting, now).map((p) => p.photo.id),
    ["1", "2"],
  );
  assert.equal(
    matchGamedayPhotos(
      Array.from({ length: 45 }, (_, i) => ({ ...p, id: String(i) })),
      d,
      meeting,
      now,
    ).length,
    40,
  );
  assert.deepEqual(
    matchGamedayPhotos(photos, d, meeting, Date.parse(d.game.startsAt)),
    [],
  );
  assert.deepEqual(
    matchGamedayPhotos(
      photos,
      d,
      { ...meeting, awayTeam: { ...meeting.awayTeam, id: "20" } },
      now,
    ),
    [],
  );
  const service = createGamedayPhotoService({
    getDraft: async () => d,
    findMeeting: async () => ({ status: "verified", game: meeting }),
    fetchPhotosInWindow: async (window) => {
      assert.equal(window.startsAt, meeting.startsAt);
      assert.equal(window.endsAt, "2026-11-01T08:30:00.000Z");
      return { status: "available", photos };
    },
    now: () => now,
  });
  const result = await service.findForDraft(d.id);
  assert.equal(result.status, "available");
  if (result.status === "available") {
    assert.equal(result.previousMeeting?.gameId, "123");
    assert.equal(result.matches.length, 2);
    assert.equal(result.matches[0]?.gameId, d.game.gameId);
  }
  await assert.rejects(service.findForDraft(d.id, AbortSignal.abort()), {
    name: "AbortError",
  });
});
