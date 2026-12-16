import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStoredFinalScoreTeam, parseStoredVerifiedCelticsGame, parseStoredCelticsDraft, parseCelticsDraftFile } from "../celtics/draftValidation.js";
import { buildCelticsFinalScoreDraft } from "../celtics/draft.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

const game = (): VerifiedCelticsGame => ({
  provider: "espn", gameId: "401910098", status: "final", startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
  homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
  awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910098", verifiedAt: "2026-12-14T12:00:00.000Z",
});

test("stored drafts round-trip with independent game data and original creation time", () => {
  const draft = buildCelticsFinalScoreDraft(game(), "2026-12-14T12:01:00.000Z")!;
  const parsed = parseStoredCelticsDraft(JSON.parse(JSON.stringify(draft)))!;
  assert.deepEqual(parsed, draft);
  parsed.game.awayTeam.score = 999;
  assert.equal(draft.game.awayTeam.score, 115);
});

test("draft files accept empty storage and independently validate every retained draft", () => {
  assert.deepEqual(parseCelticsDraftFile({ version: 3, drafts: [] }), { version: 3, drafts: [] });
  const draft = buildCelticsFinalScoreDraft(game(), "2026-12-14T12:01:00.000Z")!;
  const parsed = parseCelticsDraftFile({ version: 3, drafts: [draft] })!;
  assert.deepEqual(parsed.drafts, [draft]);
  parsed.drafts[0]!.game.awayTeam.score = 999;
  assert.equal(draft.game.awayTeam.score, 115);
});

test("legacy version-2 drafts retain verified facts while obsolete SVG is dropped and never evaluated", () => {
  const draft = buildCelticsFinalScoreDraft(game(), "2026-12-14T12:01:00.000Z")!;
  const legacy = { ...draft, scorecardSvg: '<svg><script>legacy artwork is never evaluated</script></svg>' };
  const parsed = parseCelticsDraftFile({ version: 2, drafts: [legacy] });
  assert.deepEqual(parsed, { version: 3, drafts: [draft] });
  assert.equal("scorecardSvg" in parsed!.drafts[0]!, false);
  assert.equal(parseCelticsDraftFile({ version: 3, drafts: [legacy] }), null);
  assert.equal(parseCelticsDraftFile({ version: 2, drafts: [{ ...legacy, caption: "Unverified result" }] }), null);
});

test("draft files reject invalid roots, versions, records, and duplicate game keys", () => {
  const draft = buildCelticsFinalScoreDraft(game(), "2026-12-14T12:01:00.000Z")!;
  for (const input of [null, [], {}, { version: 1, drafts: [] }, { version: 3, drafts: {} },
    { version: 3, drafts: [], extra: true }, { version: 3, drafts: [draft, null] },
    { version: 3, drafts: [draft, draft] }]) {
    assert.equal(parseCelticsDraftFile(input), null);
  }
});

test("stored drafts reject altered graphics, captions, IDs, invalid dates, and unknown fields", () => {
  const draft = buildCelticsFinalScoreDraft(game(), "2026-12-14T12:01:00.000Z")!;
  for (const input of [null, [], {}, { ...draft, extra: true }, { ...draft, id: "espn-wrong" },
    { ...draft, caption: draft.caption + " Unverified commentary." },
    { ...draft, scorecardSvg: '<svg><script>alert("injected")</script></svg>' },
    { ...draft, createdAt: "invalid" }, { ...draft, createdAt: "2026-12-14T11:59:59.999Z" },
    { ...draft, game: { ...draft.game, awayTeam: { ...draft.game.awayTeam, score: 116 } } }]) {
    assert.equal(parseStoredCelticsDraft(input), null);
  }
});

test("stored verified games retain original verification metadata and clone teams", () => {
  const source = game();
  const parsed = parseStoredVerifiedCelticsGame(source)!;
  assert.deepEqual(parsed, source);
  parsed.awayTeam.score = 999;
  assert.equal(source.awayTeam.score, 115);
});

test("stored verified games reject corrupted metadata, dates, identities, and source URLs", () => {
  const source = game();
  for (const input of [null, [], {}, { ...source, extra: true }, { ...source, provider: "other" },
    { ...source, status: "live" }, { ...source, gameId: "invalid" },
    { ...source, startsAt: "2026-12-13T20:00Z" }, { ...source, verifiedAt: "invalid" },
    { ...source, verifiedAt: "2026-12-13T19:59:59.999Z" },
    { ...source, sourceUrl: "https://untrusted.example/401910098" },
    { ...source, sourceUrl: source.sourceUrl + "?changed=true" },
    { ...source, homeTeam: { ...source.homeTeam, score: "105" } },
    { ...source, awayTeam: { ...source.awayTeam, score: 105 } },
    { ...source, awayTeam: { ...source.awayTeam, id: "18", abbreviation: "NYK" } }]) {
    assert.equal(parseStoredVerifiedCelticsGame(input), null);
  }
});

test("stored teams require normalized numeric scores and produce independent values", () => {
  const source = { id: "2", displayName: " Boston Celtics ", abbreviation: "BOS", score: 115 };
  const parsed = parseStoredFinalScoreTeam(source)!;
  assert.deepEqual(parsed, { ...source, displayName: "Boston Celtics" });
  assert.notEqual(parsed, source);
  parsed.score = 999;
  assert.equal(source.score, 115);
});

test("stored teams reject extra fields, alternate score formats, and incomplete identities", () => {
  const team = { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 };
  for (const input of [null, [], {}, { ...team, extra: true }, { ...team, score: "115" },
    { ...team, score: { value: 115, displayValue: "115" } }, { ...team, score: -1 },
    { ...team, id: 2 }, { id: "2", score: 115 }, { ...team, displayName: " " }]) {
    assert.equal(parseStoredFinalScoreTeam(input), null);
  }
});

test("stored games require explicit nonnegative integer overtime counts", () => {
  for (const overtimePeriods of [0, 1, 2, 3]) {
    assert.equal(parseStoredVerifiedCelticsGame({ ...game(), overtimePeriods })?.overtimePeriods, overtimePeriods);
  }
  for (const overtimePeriods of [undefined, null, "0", false, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(parseStoredVerifiedCelticsGame({ ...game(), overtimePeriods }), null);
  }
});
