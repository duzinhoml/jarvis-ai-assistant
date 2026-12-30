import type { CelticsCaptionContext } from "./captionContext.js";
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
  overtimePeriods: number;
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
  overtimePeriods: number;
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
  | {
      status: "verified";
      game: VerifiedCelticsGame;
      captionContext?: CelticsCaptionContext;
    }
  | { status: "not_found" }
  | { status: "unverified" };

export type CelticsFinalScoreDraft = {
  captionContext?: CelticsCaptionContext;
  id: string;
  game: VerifiedCelticsGame;
  caption: string;
  createdAt: string;
};

export type CelticsDraftFile = {
  version: 3;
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
  CelticsDraftSaveOutcome | { status: "not_found" } | { status: "unverified" };

export type FinalScoreCompetition = FinalScoreMatchup & {
  overtimePeriods: number;
};
