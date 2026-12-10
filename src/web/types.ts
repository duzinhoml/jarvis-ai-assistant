import type { WorkflowStatus, WorkflowResult } from "../workflows/index.js";

export type WorkflowRunStatus = "running" | WorkflowStatus;

export type WorkflowRun = {
  id: string;
  status: WorkflowRunStatus;
  result?: WorkflowResult;
  message?: string;
};

export type WorkflowExecutor = (signal: AbortSignal) => Promise<WorkflowResult>;
