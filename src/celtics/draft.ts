import { buildCelticsFinalScoreCaption } from "./caption.js";
import { buildCelticsScorecard } from "./scorecard.js";
import type { CelticsFinalScoreDraft, VerifiedCelticsGame } from "./types.js";

export const buildCelticsFinalScoreDraft = (
  game: VerifiedCelticsGame,
  createdAt: string,
): CelticsFinalScoreDraft | null => {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAt)
    return null;
  if (createdAt < game.verifiedAt) return null;

  const clonedGame = structuredClone(game);

  return {
    id: `${game.provider}-${game.gameId}`,
    game: clonedGame,
    caption: buildCelticsFinalScoreCaption(clonedGame),
    scorecardSvg: buildCelticsScorecard(clonedGame),
    createdAt,
  };
};
