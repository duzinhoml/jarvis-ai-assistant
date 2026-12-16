import { parseStoredVerifiedCelticsGame } from "../celtics/gameValidation.js";
import { getOpponentNickname } from "../celtics/teamNames.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

export type CanvaGameText = {
  gameId: string; boston: string; opponent: string; nickname: string; date: string; status: string;
};

export const buildCanvaGameText = (input: VerifiedCelticsGame): CanvaGameText => {
  const game = parseStoredVerifiedCelticsGame(input);
  if (!game) throw new Error("A verified final Celtics game is required.");
  const boston = game.homeTeam.id === "2" ? game.homeTeam : game.awayTeam;
  const opponent = game.homeTeam.id === "2" ? game.awayTeam : game.homeTeam;
  if (boston.score > 999 || opponent.score > 999) throw new Error("The score does not fit the approved template.");
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", month: "short", day: "numeric", year: "numeric",
  }).format(new Date(game.startsAt)).toUpperCase();
  return {
    gameId: game.gameId, boston: String(boston.score), opponent: String(opponent.score),
    nickname: getOpponentNickname(opponent.id, opponent.abbreviation).toUpperCase(), date,
    status: "FINAL",
  };
};

