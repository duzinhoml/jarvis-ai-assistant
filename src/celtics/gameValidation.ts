import { isCanonicalIsoTimestamp } from "./dates.js";
import type { FinalScoreTeam, VerifiedCelticsGame } from "./types.js";
import { isCelticsMatchup, parseEspnCompetitor } from "./validation.js";

export const parseStoredFinalScoreTeam = (
  input: unknown,
): FinalScoreTeam | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return (
        key !== "id" &&
        key !== "displayName" &&
        key !== "abbreviation" &&
        key !== "score"
      );
    })
  ) {
    return null;
  }

  if (!("score" in input) || typeof input.score !== "number") return null;

  return parseEspnCompetitor({ team: input, score: input.score });
};

export const parseStoredVerifiedCelticsGame = (
  input: unknown,
): VerifiedCelticsGame | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  const recordInput = input as Record<string, unknown>;

  if (
    Object.keys(recordInput).some((key) => {
      return (
        key !== "provider" &&
        key !== "gameId" &&
        key !== "status" &&
        key !== "startsAt" &&
        key !== "homeTeam" &&
        key !== "awayTeam" &&
        key !== "overtimePeriods" &&
        key !== "sourceUrl" &&
        key !== "verifiedAt"
      );
    })
  ) {
    return null;
  }

  if (
    recordInput.provider !== "espn" ||
    recordInput.status !== "final" ||
    typeof recordInput.gameId !== "string" ||
    !recordInput.gameId.match(/^[0-9]+$/) ||
    typeof recordInput.overtimePeriods !== "number" ||
    !Number.isSafeInteger(recordInput.overtimePeriods) ||
    recordInput.overtimePeriods < 0
  ) {
    return null;
  }

  if (!isCanonicalIsoTimestamp(recordInput.verifiedAt)) return null;
  if (!isCanonicalIsoTimestamp(recordInput.startsAt)) return null;
  if (recordInput.verifiedAt < recordInput.startsAt) return null;

  const parsedHomeTeam = parseStoredFinalScoreTeam(recordInput.homeTeam);
  const parsedAwayTeam = parseStoredFinalScoreTeam(recordInput.awayTeam);
  if (parsedHomeTeam === null || parsedAwayTeam === null) return null;

  if (
    parsedHomeTeam.id === parsedAwayTeam.id ||
    !isCelticsMatchup({ homeTeam: parsedHomeTeam, awayTeam: parsedAwayTeam }) ||
    parsedHomeTeam.score === parsedAwayTeam.score
  ) {
    return null;
  }

  if (
    recordInput.sourceUrl !==
    `https://www.espn.com/nba/game/_/gameId/${recordInput.gameId}`
  ) {
    return null;
  }

  return {
    provider: "espn",
    gameId: recordInput.gameId,
    status: "final",
    startsAt: recordInput.startsAt,
    homeTeam: parsedHomeTeam,
    awayTeam: parsedAwayTeam,
    overtimePeriods: recordInput.overtimePeriods,
    sourceUrl: recordInput.sourceUrl,
    verifiedAt: recordInput.verifiedAt,
  };
};

