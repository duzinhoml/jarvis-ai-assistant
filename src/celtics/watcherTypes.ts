import type { CelticsDraftWorkflowOutcome } from "./types.js";

export type CelticsWatcherStatus = {
  enabled: boolean;
  checking: boolean;
  lastCheckedAt: string | null;
  readyDraftId: string | null;
  message: string;
};

export type CelticsWatcherDependencies = {
  check: (signal: AbortSignal) => Promise<CelticsDraftWorkflowOutcome>;
  now: () => number;
  intervalMs: number;
};
