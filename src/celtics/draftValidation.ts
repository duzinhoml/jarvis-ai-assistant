import { isCanonicalIsoTimestamp } from "./dates.js";
import { buildCelticsFinalScoreDraft } from "./draft.js";
import type {
  CelticsDraftFile,
  CelticsFinalScoreDraft,
  FinalScoreTeam,
  VerifiedCelticsGame,
} from "./types.js";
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
    !recordInput.gameId.match(/^[0-9]+$/)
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
    sourceUrl: recordInput.sourceUrl,
    verifiedAt: recordInput.verifiedAt,
  };
};

export const parseStoredCelticsDraft = (
  input: unknown,
): CelticsFinalScoreDraft | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return (
        key !== "id" &&
        key !== "game" &&
        key !== "caption" &&
        key !== "scorecardSvg" &&
        key !== "createdAt"
      );
    })
  ) {
    return null;
  }

  if (
    !("game" in input) ||
    !("createdAt" in input) ||
    !("id" in input) ||
    !("caption" in input) ||
    !("scorecardSvg" in input)
  ) {
    return null;
  }

  const parsedGame = parseStoredVerifiedCelticsGame(input.game);
  if (parsedGame === null) return null;

  if (!isCanonicalIsoTimestamp(input.createdAt)) return null;

  const expectedDraft = buildCelticsFinalScoreDraft(
    parsedGame,
    input.createdAt,
  );
  if (expectedDraft === null) return null;

  if (
    input.id !== expectedDraft.id ||
    input.caption !== expectedDraft.caption ||
    input.scorecardSvg !== expectedDraft.scorecardSvg
  ) {
    return null;
  }

  return expectedDraft;
};

export const parseCelticsDraftFile = (
  input: unknown,
): CelticsDraftFile | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return key !== "version" && key !== "drafts";
    })
  ) {
    return null;
  }

  if (
    !("version" in input) ||
    input.version !== 1 ||
    !("drafts" in input) ||
    !Array.isArray(input.drafts)
  ) {
    return null;
  }

  const parsedDrafts: CelticsFinalScoreDraft[] = [];
  const ids = new Set<string>();

  for (const draft of input.drafts) {
    const parsedDraft = parseStoredCelticsDraft(draft);
    if (parsedDraft === null) return null;

    if (ids.has(parsedDraft.id)) return null;
    ids.add(parsedDraft.id);
    parsedDrafts.push(parsedDraft);
  }

  return { version: 1, drafts: parsedDrafts };
};
