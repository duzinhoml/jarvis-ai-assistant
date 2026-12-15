import type { CelticsDraftWorkflowOutcome } from "./types.js";

export type CelticsDraftRunStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type CelticsDraftRun = {
  id: string;
  status: CelticsDraftRunStatus;
  outcome?: CelticsDraftWorkflowOutcome;
  message?: string;
};

export type CelticsDraftClientOutcome =
  | { status: "finished"; run: CelticsDraftRun }
  | { status: "busy" }
  | { status: "unavailable" }
  | { status: "cancelled" };
