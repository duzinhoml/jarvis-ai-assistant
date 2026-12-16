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

  const finalLabel =
    game.overtimePeriods === 0
      ? "FINAL"
      : game.overtimePeriods === 1
        ? "FINAL (OT)"
        : `FINAL (${game.overtimePeriods}OT)`;

  return wonGame
    ? `${finalLabel} ☘️ | Celtics ${bostonCeltics.score}, ${opponent.displayName} ${opponent.score}

Boston gets the win over ${opponent.displayName}. Who stood out to you tonight?`
    : `${finalLabel} | Celtics ${bostonCeltics.score}, ${opponent.displayName} ${opponent.score}

Boston falls to ${opponent.displayName}. What do you want to see Boston do differently next game?`;
};
