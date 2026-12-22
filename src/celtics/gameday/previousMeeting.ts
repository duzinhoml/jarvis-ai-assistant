import {
  fetchCelticsSchedule,
  fetchCelticsSeasonSchedule,
  fetchEspnScoreboard,
} from "../source.js";
import {
  readEspnCelticsScheduleEvents,
  parseEspnFinalScheduleEvent,
  classifyEspnScheduleEvent,
} from "../validation.js";
import { findEspnScoreboardCandidate } from "../selection.js";
import { buildVerifiedCelticsGame } from "../verification.js";
import { easternScoreboardDate } from "./verification.js";
import { record, parseGamedayDraft } from "./validation.js";
import type {
  CelticsFinalGameCandidate,
  VerifiedCelticsGame,
} from "../types.js";
import type { GamedayDraft } from "./types.js";

export type PreviousMeetingOutcome =
  | { status: "verified"; game: VerifiedCelticsGame }
  | { status: "not_found" | "unavailable" };
export type PreviousMeetingDependencies = {
  fetchSchedule: typeof fetchCelticsSchedule;
  fetchSeasonSchedule: typeof fetchCelticsSeasonSchedule;
  fetchScoreboard: typeof fetchEspnScoreboard;
  now: () => number;
};

/** Search all three competition phases, including the preceding NBA season. Never use the last unrelated final. */
export async function findPreviousMeeting(
  input: GamedayDraft,
  signal?: AbortSignal,
  deps: PreviousMeetingDependencies = {
    fetchSchedule: fetchCelticsSchedule,
    fetchSeasonSchedule: fetchCelticsSeasonSchedule,
    fetchScoreboard: fetchEspnScoreboard,
    now: Date.now,
  },
): Promise<PreviousMeetingOutcome> {
  signal?.throwIfAborted();
  const draft = parseGamedayDraft(input),
    now = deps.now();
  if (!draft || !Number.isFinite(now) || Date.parse(draft.game.startsAt) <= now)
    return { status: "unavailable" };
  const opponent =
    draft.game.homeTeam.id === "2" ? draft.game.awayTeam : draft.game.homeTeam;
  try {
    const current = await deps.fetchSchedule(signal);
    signal?.throwIfAborted();
    if (
      !record(current) ||
      !record(current.season) ||
      !Number.isInteger(current.season.year) ||
      ![1, 2, 3].includes(current.season.type)
    )
      return { status: "unavailable" };
    const year = current.season.year;
    const upcomingDate = new Date(draft.game.startsAt);
    const expectedSeason =
      upcomingDate.getUTCFullYear() + (upcomingDate.getUTCMonth() >= 6 ? 1 : 0);
    if (year !== expectedSeason) return { status: "unavailable" };
    if (
      year < new Date(now).getUTCFullYear() - 1 ||
      year > new Date(now).getUTCFullYear() + 1
    )
      return { status: "unavailable" };
    for (const season of [year, year - 1]) {
      const candidates: CelticsFinalGameCandidate[] = [];
      const seen = new Set<string>();
      for (const phase of [1, 2, 3]) {
        const data =
          season === year && phase === current.season.type
            ? current
            : await deps.fetchSeasonSchedule(season, phase, signal);
        signal?.throwIfAborted();
        const events = readEspnCelticsScheduleEvents(data);
        if (!record(data) || !events) return { status: "unavailable" };
        if (events.length === 0 && data.requestedSeason === undefined) continue;
        if (
          !record(data.requestedSeason) ||
          data.requestedSeason.year !== season ||
          data.requestedSeason.type !== phase
        )
          return { status: "unavailable" };
        for (const e of events) {
          if (
            !record(e) ||
            !Array.isArray(e.competitions) ||
            e.competitions.length !== 1 ||
            !record(e.competitions[0]) ||
            !Array.isArray(e.competitions[0].competitors)
          )
            return { status: "unavailable" };
          if (
            !e.competitions[0].competitors.some(
              (c: unknown) =>
                record(c) && record(c.team) && c.team.id === opponent.id,
            )
          )
            continue;
          const status = classifyEspnScheduleEvent(e);
          if (status === "invalid") return { status: "unavailable" };
          if (status !== "final") continue;
          const game = parseEspnFinalScheduleEvent(e);
          if (
            !game ||
            Date.parse(game.startsAt) > now ||
            Date.parse(game.startsAt) >= Date.parse(draft.game.startsAt) ||
            seen.has(game.gameId)
          )
            return { status: "unavailable" };
          seen.add(game.gameId);
          candidates.push(game);
        }
      }
      candidates.sort(
        (a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt),
      );
      const latest = candidates[0];
      if (!latest) continue;
      if (candidates[1]?.startsAt === latest.startsAt)
        return { status: "unavailable" };
      const response = await deps.fetchScoreboard(
        easternScoreboardDate(latest.startsAt),
        signal,
      );
      signal?.throwIfAborted();
      const candidate = findEspnScoreboardCandidate(response, latest.gameId);
      const game =
        candidate &&
        buildVerifiedCelticsGame(
          latest,
          candidate,
          new Date(deps.now()).toISOString(),
        );
      return game ? { status: "verified", game } : { status: "unavailable" };
    }
    return { status: "not_found" };
  } catch {
    signal?.throwIfAborted();
    return { status: "unavailable" };
  }
}
