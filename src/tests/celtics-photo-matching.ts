import test from "node:test";
import assert from "node:assert/strict";
import { isPhotoWithinGameWindow, captionMentionsOpponent, matchPhotosToGame } from "../celtics/photoMatching.js";
import type { CelticsPhotoCandidate } from "../celtics/photoTypes.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

const game = (startsAt = "2026-12-17T00:30:00.000Z"): VerifiedCelticsGame => ({
  provider: "espn", gameId: "123", status: "final", startsAt, overtimePeriods: 0,
  homeTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
  awayTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/123",
  verifiedAt: new Date(Date.parse(startsAt) + 3 * 60 * 60 * 1000).toISOString(),
});
const photo = (postedAt: string): CelticsPhotoCandidate => ({
  id: "456", postId: "456", imageUrl: "https://example.fbcdn.net/photo.jpg",
  sourceUrl: "https://www.instagram.com/p/EXAMPLE/", postedAt, caption: "Synthetic caption",
});

test("matcher orders opponent clues first, then newest posts, while preserving ties and input order", () => {
  const input = game();
  const candidates = [
    { ...photo("2026-12-17T04:00:00.000Z"), id: "1", caption: "Let's go" },
    { ...photo("2026-12-17T01:00:00.000Z"), id: "2", caption: "Nets" },
    { ...photo("2026-12-17T02:00:00.000Z"), id: "3", caption: "BKN" },
    { ...photo("2026-12-17T02:00:00.000Z"), id: "4", caption: "Nets" },
    { ...photo("2026-12-17T03:00:00.000Z"), id: "5", caption: "Let's go" },
  ];
  const before = structuredClone(candidates);
  assert.deepEqual(matchPhotosToGame(candidates, input).map(match => match.photo.id), ["3", "4", "2", "1", "5"]);
  assert.deepEqual(candidates, before);
});

test("matcher keeps in-window photos, excludes other times, deduplicates, and records caption clues", () => {
  const input = game();
  const candidates = [
    { ...photo("2026-12-17T01:00:00.000Z"), id: "1", caption: "NETS tonight" },
    { ...photo("2026-12-17T02:00:00.000Z"), id: "2", caption: "Let's go" },
    { ...photo("2026-12-17T03:00:00.000Z"), id: "1" },
    { ...photo("2026-12-16T23:00:00.000Z"), id: "3", caption: "Nets" },
    { ...photo("2026-12-17T10:00:00.000Z"), id: "4", caption: "Nets" },
  ];
  const before = structuredClone(candidates);
  const result = matchPhotosToGame(candidates, input);
  assert.deepEqual(result.map(match => [match.photo.id, match.gameId, match.opponentMentioned]), [
    ["1", "123", true], ["2", "123", false],
  ]);
  assert.deepEqual(candidates, before);
});

test("matcher handles invalid or empty input games and bounds processing to forty photos", () => {
  const input = game();
  assert.deepEqual(matchPhotosToGame([], input), []);
  assert.deepEqual(matchPhotosToGame([photo(input.startsAt)], { ...input, status: "live" } as unknown as VerifiedCelticsGame), []);
  const candidates = Array.from({ length: 41 }, (_, i) => ({ ...photo(input.startsAt), id: String(i + 1) }));
  assert.equal(matchPhotosToGame(candidates, input).length, 40);
});

test("caption clue accepts full names, nicknames, abbreviations and normalized punctuation", () => {
  const input = game();
  for (const caption of ["Facing the Brooklyn Nets tonight", "vs. NETS!", "#BKN", "ＮＥＴＳ ☘️"]) {
    assert.equal(captionMentionsOpponent({ ...photo(input.startsAt), caption }, input), true);
  }
  for (const caption of ["magnets", "netscape", "Celtics win", "", "No caption about this opponent"]) {
    assert.equal(captionMentionsOpponent({ ...photo(input.startsAt), caption }, input), false);
  }
});

test("caption clue finds the opponent when Boston is away and matches multi-word nicknames", () => {
  const input = game();
  [input.homeTeam, input.awayTeam] = [input.awayTeam, input.homeTeam];
  assert.equal(captionMentionsOpponent({ ...photo(input.startsAt), caption: "Nets" }, input), true);
  input.homeTeam = { id: "22", displayName: "Portland Trail Blazers", abbreviation: "POR", score: 105 };
  assert.equal(captionMentionsOpponent({ ...photo(input.startsAt), caption: "Taking on the Trail—Blazers" }, input), true);
  assert.equal(captionMentionsOpponent({ ...photo(input.startsAt), caption: "trail blazersfan" }, input), false);
});

test("caption clue rejects an invalid game and never mutates a photo or game", () => {
  const input = Object.freeze(game());
  const candidate = Object.freeze({ ...photo(input.startsAt), caption: "Nets" });
  assert.equal(captionMentionsOpponent(candidate, input), true);
  assert.equal(captionMentionsOpponent(candidate, { ...input, status: "live" } as unknown as VerifiedCelticsGame), false);
});

test("photo window includes both boundaries but rejects photos before tip-off or after eight hours", () => {
  const input = game();
  const start = Date.parse(input.startsAt);
  for (const [offset, expected] of [[-1, false], [0, true], [3_600_000, true], [28_800_000, true], [28_800_001, false]] as const) {
    assert.equal(isPhotoWithinGameWindow(photo(new Date(start + offset).toISOString()), input), expected);
  }
});

test("photo window uses instants across midnight and daylight-saving transitions", () => {
  assert.equal(isPhotoWithinGameWindow(photo("2026-12-17T04:30:00.000Z"), game()), true);
  const fallBack = game("2026-11-01T05:30:00.000Z");
  assert.equal(isPhotoWithinGameWindow(photo("2026-11-01T13:30:00.000Z"), fallBack), true);
  assert.equal(isPhotoWithinGameWindow(photo("2026-11-01T13:30:00.001Z"), fallBack), false);
});

test("photo window rejects invalid games and timestamps without modifying inputs", () => {
  const input = game();
  for (const timestamp of ["not a date", "2026-12-17T03:30:00Z", "2026-12-17"]) {
    assert.equal(isPhotoWithinGameWindow(photo(timestamp), input), false);
  }
  assert.equal(isPhotoWithinGameWindow(photo(input.startsAt), { ...input, status: "live" } as unknown as VerifiedCelticsGame), false);
  const candidate = Object.freeze(photo(input.startsAt));
  assert.equal(isPhotoWithinGameWindow(candidate, Object.freeze(input)), true);
});
