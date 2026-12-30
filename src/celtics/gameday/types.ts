export type GamedayTeam = {
  id: string;
  displayName: string;
  abbreviation: string;
  record: string;
};

export type GamedayGame = {
  provider: "espn";
  gameId: string;
  status: "scheduled";
  startsAt: string;
  homeTeam: GamedayTeam;
  awayTeam: GamedayTeam;
  venue: string;
  location: string;
  seasonLabel: string;
  viewingOptions: string[];
  winStreak?: number;
  specialEvent?: "NBA CUP";
  sourceUrl: string;
  verifiedAt: string;
};

export type GamedayDraft = {
  kind: "gameday";
  id: string;
  revision: string;
  game: GamedayGame;
  caption: string;
  createdAt: string;
};

export type GamedayOutcome =
  | { status: "verified"; draft: GamedayDraft }
  | { status: "not_found" | "unverified" };
