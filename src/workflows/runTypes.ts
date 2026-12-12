import type { WorkflowStatus, WorkflowResult } from "./types.js";

export type WorkflowRunStatus = "running" | WorkflowStatus;

export type WorkflowRun = {
  id: string;
  status: WorkflowRunStatus;
  result?: WorkflowResult;
  message?: string;
};

export type WorkflowExecutor = (signal: AbortSignal) => Promise<WorkflowResult>;

export type WorkflowAdmission = {
  id: string;
  serviceId: string;
  sequence: number;
};

export type WorkflowClientOutcome =
  | { status: "finished"; run: WorkflowRun }
  | { status: "busy" }
  | { status: "cancelled" }
  | { status: "unavailable" }
  | { status: "unconfirmed" };
