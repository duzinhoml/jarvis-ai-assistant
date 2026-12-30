import type { CelticsCaptionContext } from "./captionContext.js";
import { buildCelticsFinalScoreCaption } from "./caption.js";
import type { CelticsFinalScoreDraft, VerifiedCelticsGame } from "./types.js";

export const buildCelticsFinalScoreDraft = (
  game: VerifiedCelticsGame,
  createdAt: string,
  captionContext?: CelticsCaptionContext,
): CelticsFinalScoreDraft | null => {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAt)
    return null;
  if (createdAt < game.verifiedAt) return null;

  const clonedGame = structuredClone(game);

  return {
    id: `${game.provider}-${game.gameId}`,
    game: clonedGame,
    caption: buildCelticsFinalScoreCaption(clonedGame, captionContext),
    ...(captionContext && Object.keys(captionContext).length
      ? { captionContext: structuredClone(captionContext) }
      : {}),
    createdAt,
  };
};
