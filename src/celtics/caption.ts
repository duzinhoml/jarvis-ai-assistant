import type { FinalScoreTeam, VerifiedCelticsGame } from "./types.js";

export const buildCelticsFinalScoreCaption = (
  game: VerifiedCelticsGame,
): string => {
  let bostonCeltics: FinalScoreTeam;
  let opponent: FinalScoreTeam;

  if (game.homeTeam.id === "2") {
    bostonCeltics = game.homeTeam;
    opponent = game.awayTeam;
  } else {
    bostonCeltics = game.awayTeam;
    opponent = game.homeTeam;
  }

  const wonGame = bostonCeltics.score > opponent.score;
  const margin = Math.abs(bostonCeltics.score - opponent.score);

  const formattedDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(game.startsAt));

  return `FINAL: ${bostonCeltics.displayName} ${bostonCeltics.score}, ${opponent.displayName} ${opponent.score}.
Boston ${wonGame ? "wins" : "falls"} by ${margin}.
${formattedDate}
Source: ${game.sourceUrl}`;
};
