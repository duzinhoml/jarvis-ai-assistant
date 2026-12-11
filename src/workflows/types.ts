export type WorkflowStepId =
  | "open_workspace"
  | "read_checkpoint"
  | "read_git_status"
  | "prepare_briefing";

export type WorkflowStepStatus =
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped";

export type WorkflowStepResult = {
  step: WorkflowStepId;
  status: WorkflowStepStatus;
  message: string;
};

export type WorkflowStatus = "completed" | "failed" | "cancelled";

export type WorkflowResult = {
  status: WorkflowStatus;
  steps: WorkflowStepResult[];
  briefing?: string;
};

export type ProjectCheckpoint = {
  milestone: string;
  lastCompletedStep: string;
  nextStep: string;
  blockers: string;
};

export type CodingSessionConfig = {
  workspacePath: string;
};

export type CodingSessionDependencies = {
  openWorkspace: (workspacePath: string, signal?: AbortSignal) => Promise<void>;
  readCheckpoint: (
    workspacePath: string,
    signal?: AbortSignal,
  ) => Promise<string>;
  readGitStatus: (
    workspacePath: string,
    signal?: AbortSignal,
  ) => Promise<string>;
};

export type GitStatusSummary = {
  branch: string | null;
  stagedFiles: number;
  unstagedFiles: number;
  untrackedFiles: number;
};
