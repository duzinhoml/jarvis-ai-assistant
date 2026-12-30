import { validStreak, type CelticsCaptionContext } from "./captionContext.js";
import type { FinalScoreTeam, VerifiedCelticsGame } from "./types.js";

export const buildCelticsFinalScoreCaption = (
  game: VerifiedCelticsGame,
  context: CelticsCaptionContext = {},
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

  const { winStreak, previousWinStreak, topPerformer } = context;
  const streakLine =
    wonGame && validStreak(winStreak) && winStreak >= 3
      ? ` That's ${winStreak} straight for Boston.`
      : !wonGame && validStreak(previousWinStreak) && previousWinStreak >= 5
        ? ` The ${previousWinStreak}-game win streak comes to an end.`
        : "";
  const performer =
    topPerformer &&
    typeof topPerformer.name === "string" &&
    topPerformer.name.trim() &&
    topPerformer.name.length <= 120 &&
    !/[\x00-\x1f\x7f]/.test(topPerformer.name) &&
    Number.isSafeInteger(topPerformer.points) &&
    topPerformer.points > 0 &&
    topPerformer.points <= bostonCeltics.score
      ? wonGame
        ? ` ${topPerformer.name} led the way with ${topPerformer.points} points.`
        : ` ${topPerformer.name} finished with ${topPerformer.points} points in the loss.`
      : "";
  return [
    `${finalLabel}${wonGame ? " ☘️" : ""} | Celtics ${bostonCeltics.score}, ${opponent.displayName} ${opponent.score}`,
    `${wonGame ? `Boston gets the win over ${opponent.displayName}.` : `Boston falls to ${opponent.displayName}.`}${performer}${streakLine}`,
    wonGame
      ? "Who stood out to you tonight?"
      : "What do you want to see Boston do differently next game?",
    "#DifferentHere #Celtics #BleedGreen",
  ].join("\n\n");
};

/** Read compatibility only. New drafts always use the current caption format above. */
export const buildLegacyCelticsFinalScoreCaption = (
  game: VerifiedCelticsGame,
): string => {
  const bostonCeltics =
    game.homeTeam.id === "2" ? game.homeTeam : game.awayTeam;
  const opponent = game.homeTeam.id === "2" ? game.awayTeam : game.homeTeam;
  const scoreLine = buildCelticsFinalScoreCaption(game).split("\n")[0]!;
  return `${scoreLine}\n\n${bostonCeltics.score > opponent.score ? `Boston gets the win over ${opponent.displayName}. Who stood out to you tonight?` : `Boston falls to ${opponent.displayName}. What do you want to see Boston do differently next game?`}`;
};
