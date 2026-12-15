export type FinalScoreTeam = {
  id: string;
  displayName: string;
  abbreviation: string;
  score: number;
};

export type VerifiedCelticsGame = {
  provider: "espn";
  gameId: string;
  status: "final";
  startsAt: string;
  homeTeam: FinalScoreTeam;
  awayTeam: FinalScoreTeam;
  sourceUrl: string;
  verifiedAt: string;
};

export type FinalScoreMatchup = {
  homeTeam: FinalScoreTeam;
  awayTeam: FinalScoreTeam;
};

export type CelticsFinalGameCandidate = {
  gameId: string;
  startsAt: string;
  homeTeam: FinalScoreTeam;
  awayTeam: FinalScoreTeam;
};

export type CelticsScheduleSelection =
  | { status: "found"; game: CelticsFinalGameCandidate }
  | { status: "not_found" }
  | { status: "invalid" };

export type CelticsVerificationDependencies = {
  fetchSchedule: (signal?: AbortSignal) => Promise<unknown>;
  fetchScoreboard: (date: string, signal?: AbortSignal) => Promise<unknown>;
  now: () => number;
};

export type CelticsVerificationOutcome =
  | { status: "verified"; game: VerifiedCelticsGame }
  | { status: "not_found" }
  | { status: "unverified" };

export type CelticsFinalScoreDraft = {
  id: string;
  game: VerifiedCelticsGame;
  caption: string;
  scorecardSvg: string;
  createdAt: string;
};

export type CelticsDraftFile = {
  version: 1;
  drafts: CelticsFinalScoreDraft[];
};

export type CelticsDraftSaveOutcome =
  | { status: "created"; draft: CelticsFinalScoreDraft }
  | { status: "existing"; draft: CelticsFinalScoreDraft }
  | { status: "source_changed"; draft: CelticsFinalScoreDraft };

export type CelticsDraftWorkflowDependencies = {
  verification: CelticsVerificationDependencies;
  saveDraft: (
    draft: CelticsFinalScoreDraft,
    signal?: AbortSignal,
  ) => Promise<CelticsDraftSaveOutcome>;
};

export type CelticsDraftWorkflowOutcome =
  | CelticsDraftSaveOutcome
  | { status: "not_found" }
  | { status: "unverified" };
