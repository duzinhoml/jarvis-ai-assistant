import { deriveFinalCaptionContext } from "./captionContext.js";
import { getEspnScoreboardDate } from "./dates.js";
import {
  findEspnScoreboardCandidate,
  selectLatestCelticsFinal,
} from "./selection.js";
import type {
  CelticsVerificationDependencies,
  CelticsVerificationOutcome,
} from "./types.js";
import { buildVerifiedCelticsGame } from "./verification.js";

export const verifyLatestCelticsGame = async (
  dependencies: CelticsVerificationDependencies,
  signal?: AbortSignal,
): Promise<CelticsVerificationOutcome> => {
  signal?.throwIfAborted();
  const scheduleReponse = await dependencies.fetchSchedule(signal);
  signal?.throwIfAborted();

  const outcome = selectLatestCelticsFinal(scheduleReponse, dependencies.now());
  if (outcome.status === "not_found") return { status: "not_found" };
  if (outcome.status === "invalid") return { status: "unverified" };

  const date = getEspnScoreboardDate(outcome.game.startsAt);
  if (date === null) return { status: "unverified" };

  const scoreboardResponse = await dependencies.fetchScoreboard(date, signal);
  signal?.throwIfAborted();

  const matchingCandidate = findEspnScoreboardCandidate(
    scoreboardResponse,
    outcome.game.gameId,
  );
  if (matchingCandidate === null) return { status: "unverified" };

  const verificationDate = new Date(dependencies.now());
  if (Number.isNaN(verificationDate.getTime())) return { status: "unverified" };

  const game = buildVerifiedCelticsGame(
    outcome.game,
    matchingCandidate,
    verificationDate.toISOString(),
  );

  if (game === null) return { status: "unverified" };
  const captionContext = deriveFinalCaptionContext(
    scheduleReponse,
    scoreboardResponse,
    game,
  );
  return {
    status: "verified",
    game,
    ...(Object.keys(captionContext).length ? { captionContext } : {}),
  };
};
