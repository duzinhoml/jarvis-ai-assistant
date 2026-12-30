import {
  classifyEspnScheduleEvent,
  parseEspnFinalScheduleEvent,
  readEspnCelticsScheduleEvents,
  parseEspnGameDate,
  parseScoreValue,
} from "./validation.js";
import { findEspnScoreboardCandidate } from "./selection.js";
import { celticsCandidatesAgree } from "./verification.js";
import type {
  CelticsFinalGameCandidate,
  VerifiedCelticsGame,
} from "./types.js";
export type CelticsCaptionContext = {
  winStreak?: number;
  previousWinStreak?: number;
  topPerformer?: { name: string; points: number };
};
const record = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const validStreak = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1000;
export { validStreak };

export function parseCaptionContext(
  value: unknown,
  game: VerifiedCelticsGame,
): CelticsCaptionContext | null {
  if (
    !record(value) ||
    Object.keys(value).some(
      (k) => !["winStreak", "previousWinStreak", "topPerformer"].includes(k),
    )
  )
    return null;
  if (
    (value.winStreak !== undefined && !validStreak(value.winStreak)) ||
    (value.previousWinStreak !== undefined &&
      !validStreak(value.previousWinStreak))
  )
    return null;
  const top = value.topPerformer,
    boston = game.homeTeam.id === "2" ? game.homeTeam : game.awayTeam;
  if (
    top !== undefined &&
    (!record(top) ||
      Object.keys(top).length !== 2 ||
      typeof top.name !== "string" ||
      !top.name.trim() ||
      top.name.length > 120 ||
      /[\x00-\x1f\x7f]/.test(top.name) ||
      !Number.isSafeInteger(top.points) ||
      top.points <= 0 ||
      top.points > boston.score)
  )
    return null;
  return structuredClone(value) as CelticsCaptionContext;
}

function history(
  schedule: unknown,
  targetId: string,
  asOf: number,
  includeTarget: boolean,
): CelticsFinalGameCandidate[] | undefined {
  const events = readEspnCelticsScheduleEvents(schedule);
  if (!events || !Number.isFinite(asOf)) return;
  const targets = events.filter((e) => record(e) && e.id === targetId);
  if (targets.length !== 1 || !record(targets[0])) return;
  const seasonType = targets[0].seasonType?.type;
  if (![1, 2, 3].includes(seasonType)) return;
  const games: CelticsFinalGameCandidate[] = [];
  const ids = new Set<string>(),
    times = new Set<string>();
  for (const event of events) {
    if (!record(event)) return;
    const startsAt = parseEspnGameDate(event.date);
    if (!startsAt) return;
    if (
      Date.parse(startsAt) > asOf ||
      (!includeTarget && event.id === targetId)
    )
      continue;
    if (![1, 2, 3].includes(event.seasonType?.type)) return;
    if (event.seasonType.type !== seasonType) continue;
    const state = event.competitions?.[0]?.status?.type?.name;
    if (
      ["STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_CANCELLED"].includes(
        state,
      )
    )
      continue;
    if (classifyEspnScheduleEvent(event) !== "final") return; // Incomplete intervening games make the streak unknown.
    const game = parseEspnFinalScheduleEvent(event);
    if (!game || ids.has(game.gameId) || times.has(game.startsAt)) return;
    ids.add(game.gameId);
    times.add(game.startsAt);
    games.push(game);
  }
  return games.sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
}
const won = (g: CelticsFinalGameCandidate) =>
  g.homeTeam.id === "2"
    ? g.homeTeam.score > g.awayTeam.score
    : g.awayTeam.score > g.homeTeam.score;
function streak(
  schedule: unknown,
  games: CelticsFinalGameCandidate[] | undefined,
  seasonType: number,
): number | undefined {
  if (!games?.length || games.length > 1000) return;
  let count = 0;
  for (const game of games) {
    if (!won(game)) return count;
    count++;
  }
  // A run reaching the start of an identified full-season response is the season-opening streak.
  if (
    record(schedule) &&
    record(schedule.season) &&
    Number.isInteger(schedule.season.year) &&
    schedule.season.year >= 2000 &&
    schedule.season.year <= 2200 &&
    schedule.season.type === seasonType
  )
    return count;
  return; // Do not call a truncated all-wins history an exact streak.
}
export function derivePregameWinStreak(
  schedule: unknown,
  targetId: string,
  now: number,
): number | undefined {
  const events = readEspnCelticsScheduleEvents(schedule),
    target = events?.find((e) => record(e) && e.id === targetId);
  if (!record(target)) return;
  const startsAt = parseEspnGameDate(target.date);
  if (!startsAt) return;
  return streak(
    schedule,
    history(schedule, targetId, Math.min(now, Date.parse(startsAt) - 1), false),
    target.seasonType?.type,
  );
}
function pointsLeader(
  event: unknown,
  game: VerifiedCelticsGame,
): { name: string; points: number; id?: string } | undefined {
  if (
    !record(event) ||
    !Array.isArray(event.competitions) ||
    event.competitions.length !== 1
  )
    return;
  const c = event.competitions[0];
  if (!record(c) || !Array.isArray(c.competitors)) return;
  const teams = c.competitors.filter(
    (t: unknown) => record(t) && t.team?.id === "2",
  );
  if (teams.length !== 1) return;
  const team = teams[0],
    groups = Array.isArray(team.leaders)
      ? team.leaders.filter((g: unknown) => record(g) && g.name === "points")
      : [];
  if (
    groups.length !== 1 ||
    !Array.isArray(groups[0].leaders) ||
    !groups[0].leaders.length
  )
    return;
  const boston = game.homeTeam.id === "2" ? game.homeTeam : game.awayTeam;
  const leaders = [];
  for (const leader of groups[0].leaders) {
    if (!record(leader) || !record(leader.athlete)) return;
    const points = parseScoreValue(leader.value),
      athlete = leader.athlete,
      name = athlete.fullName ?? athlete.displayName;
    if (
      points === null ||
      points <= 0 ||
      points > boston.score ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 120 ||
      /[\x00-\x1f\x7f]/.test(name) ||
      (athlete.team?.id !== undefined && athlete.team.id !== "2") ||
      (leader.team?.id !== undefined && leader.team.id !== "2")
    )
      return;
    if (
      leader.displayValue !== undefined &&
      (typeof leader.displayValue !== "string" ||
        !/^\d+(?: PTS)?$/i.test(leader.displayValue) ||
        parseScoreValue(leader.displayValue.split(" ")[0]) !== points)
    )
      return;
    leaders.push({
      name: name.trim(),
      points,
      ...(typeof athlete.id === "string" && /^\d+$/.test(athlete.id)
        ? { id: athlete.id }
        : {}),
    });
  }
  return leaders.sort((a, b) => b.points - a.points)[0];
}
export function deriveFinalCaptionContext(
  schedule: unknown,
  scoreboard: unknown,
  game: VerifiedCelticsGame,
): CelticsCaptionContext {
  const result: CelticsCaptionContext = {};
  const events = readEspnCelticsScheduleEvents(schedule);
  const matches =
    events?.filter((e) => record(e) && e.id === game.gameId) ?? [];
  const raw = matches.length === 1 ? matches[0] : undefined;
  const parsed = parseEspnFinalScheduleEvent(raw),
    board = findEspnScoreboardCandidate(scoreboard, game.gameId);
  if (
    !parsed ||
    !board ||
    !celticsCandidatesAgree(parsed, game) ||
    !celticsCandidatesAgree(board, game)
  )
    return result;
  const games = history(schedule, game.gameId, Date.parse(game.startsAt), true);
  if (games?.[0]?.gameId === game.gameId) {
    const seasonType = record(raw) ? raw.seasonType?.type : undefined;
    if (won(game)) {
      const count = streak(schedule, games, seasonType);
      if (count !== undefined) result.winStreak = count;
    } else {
      const count = streak(schedule, games.slice(1), seasonType);
      if (count !== undefined) result.previousWinStreak = count;
    }
  }
  const boardEvents =
    record(scoreboard) && Array.isArray(scoreboard.events)
      ? scoreboard.events
      : [];
  const a = pointsLeader(raw, game),
    b = pointsLeader(
      boardEvents.find((e: unknown) => record(e) && e.id === game.gameId),
      game,
    );
  if (
    a &&
    b &&
    (a.points !== b.points ||
      (a.id && b.id
        ? a.id !== b.id
        : a.name.normalize("NFKC").toLowerCase() !==
          b.name.normalize("NFKC").toLowerCase()))
  )
    return result;
  const topPerformer = b ?? a;
  if (topPerformer)
    result.topPerformer = {
      name: topPerformer.name,
      points: topPerformer.points,
    };
  return result;
}
/** Only explicit source labels, never inferred dates or matchups, identify an NBA Cup game. */
export function specialCaptionEvent(
  ...events: unknown[]
): "NBA CUP" | undefined {
  for (const event of events) {
    if (!record(event)) continue;
    const c = event.competitions?.[0];
    const notes = [
      ...(Array.isArray(event.notes) ? event.notes : []),
      ...(record(c) && Array.isArray(c.notes) ? c.notes : []),
    ];
    const labels = [
      event.seasonType?.name,
      event.season?.slug,
      ...notes.map((n) => (record(n) ? n.headline : undefined)),
    ];
    if (
      labels.some(
        (s) =>
          typeof s === "string" &&
          /\b(?:nba\s+cup|in-season tournament)\b/i.test(s),
      )
    )
      return "NBA CUP";
  }
}
