import type {
  CelticsFinalGameCandidate,
  VerifiedCelticsGame,
} from "./types.js";

export const celticsCandidatesAgree = (
  schedule: CelticsFinalGameCandidate,
  scoreboard: CelticsFinalGameCandidate,
): boolean => {
  const hasSameGameId = schedule.gameId === scoreboard.gameId;
  const hasSameStartTime = schedule.startsAt === scoreboard.startsAt;
  const hasSameHomeInfo =
    schedule.homeTeam.id === scoreboard.homeTeam.id &&
    schedule.homeTeam.displayName === scoreboard.homeTeam.displayName &&
    schedule.homeTeam.abbreviation === scoreboard.homeTeam.abbreviation &&
    schedule.homeTeam.score === scoreboard.homeTeam.score;
  const hasSameAwayInfo =
    schedule.awayTeam.id === scoreboard.awayTeam.id &&
    schedule.awayTeam.displayName === scoreboard.awayTeam.displayName &&
    schedule.awayTeam.abbreviation === scoreboard.awayTeam.abbreviation &&
    schedule.awayTeam.score === scoreboard.awayTeam.score;

  return (
    hasSameGameId &&
    hasSameStartTime &&
    hasSameHomeInfo &&
    hasSameAwayInfo &&
    schedule.overtimePeriods === scoreboard.overtimePeriods
  );
};

export const buildVerifiedCelticsGame = (
  schedule: CelticsFinalGameCandidate,
  scoreboard: CelticsFinalGameCandidate,
  verifiedAt: string,
): VerifiedCelticsGame | null => {
  if (!celticsCandidatesAgree(schedule, scoreboard)) return null;

  const date = new Date(verifiedAt);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString() !== verifiedAt) return null;

  if (verifiedAt < schedule.startsAt) return null;

  return {
    provider: "espn",
    gameId: schedule.gameId,
    status: "final",
    startsAt: schedule.startsAt,
    homeTeam: { ...schedule.homeTeam },
    awayTeam: { ...schedule.awayTeam },
    overtimePeriods: schedule.overtimePeriods,
    sourceUrl: `https://www.espn.com/nba/game/_/gameId/${schedule.gameId}`,
    verifiedAt,
  };
};
