import type {
  CodingSessionConfig,
  CodingSessionDependencies,
  WorkflowResult,
  WorkflowStepResult,
} from "./types.js";
import { parseProjectCheckpoint } from "./checkpoint.js";
import { buildCheckpointBriefing, buildGitStatusBriefing } from "./briefing.js";
import { parseGitStatus } from "./gitStatus.js";
import type { CodingSessionRequest } from "./runTypes.js";
import type { CodingSessionHandoff } from "./handoffTypes.js";

export const prepareCodingSession = async (
  config: CodingSessionConfig,
  dependencies: CodingSessionDependencies,
  signal?: AbortSignal,
  request?: CodingSessionRequest,
  handoff?: CodingSessionHandoff | null,
): Promise<WorkflowResult> => {
  const steps: WorkflowStepResult[] = [];

  if (signal?.aborted) {
    return {
      status: "cancelled",
      steps: [
        {
          step: "open_workspace",
          status: "cancelled",
          message:
            "Coding-session preparation was cancelled before opening the workspace.",
        },
        {
          step: "read_checkpoint",
          status: "skipped",
          message: "Checkpoint reading was skipped.",
        },
        {
          step: "read_git_status",
          status: "skipped",
          message: "Git status reading was skipped.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  //   Open Workspace
  try {
    await dependencies.openWorkspace(config.workspacePath, signal);
  } catch (error) {
    if (signal?.aborted) {
      return {
        status: "cancelled",
        steps: [
          {
            step: "open_workspace",
            status: "cancelled",
            message:
              "Workspace opening was cancelled; the workspace may already have opened.",
          },
          {
            step: "read_checkpoint",
            status: "skipped",
            message: "Checkpoint reading was skipped.",
          },
          {
            step: "read_git_status",
            status: "skipped",
            message: "Git status reading was skipped.",
          },
          {
            step: "prepare_briefing",
            status: "skipped",
            message: "Briefing preparation was skipped.",
          },
        ],
      };
    }

    return {
      status: "failed",
      steps: [
        {
          step: "open_workspace",
          status: "failed",
          message:
            "The workspace-opening request did not complete successfully.",
        },
        {
          step: "read_checkpoint",
          status: "skipped",
          message: "Checkpoint reading was skipped.",
        },
        {
          step: "read_git_status",
          status: "skipped",
          message: "Git status reading was skipped.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  steps.push({
    step: "open_workspace",
    status: "completed",
    message:
      "macOS accepted the request to open the JARVIS workspace in Visual Studio Code.",
  });

  if (signal?.aborted) {
    return {
      status: "cancelled",
      steps: [
        ...steps,
        {
          step: "read_checkpoint",
          status: "cancelled",
          message:
            "Coding-session preparation was cancelled before reading the checkpoint.",
        },
        {
          step: "read_git_status",
          status: "skipped",
          message: "Git status reading was skipped.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  //   Read Checkpoint
  let checkpointContent: string;
  try {
    checkpointContent = await dependencies.readCheckpoint(
      config.workspacePath,
      signal,
    );
  } catch (error) {
    if (signal?.aborted) {
      return {
        status: "cancelled",
        steps: [
          ...steps,
          {
            step: "read_checkpoint",
            status: "cancelled",
            message: "Checkpoint reading was cancelled.",
          },
          {
            step: "read_git_status",
            status: "skipped",
            message: "Git status reading was skipped.",
          },
          {
            step: "prepare_briefing",
            status: "skipped",
            message: "Briefing preparation was skipped.",
          },
        ],
      };
    }

    return {
      status: "failed",
      steps: [
        ...steps,
        {
          step: "read_checkpoint",
          status: "failed",
          message: "The project checkpoint could not be read.",
        },
        {
          step: "read_git_status",
          status: "skipped",
          message: "Git status reading was skipped.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  steps.push({
    step: "read_checkpoint",
    status: "completed",
    message: "The project checkpoint was read.",
  });

  if (signal?.aborted) {
    return {
      status: "cancelled",
      steps: [
        ...steps,
        {
          step: "read_git_status",
          status: "cancelled",
          message:
            "Coding-session preparation was cancelled before reading Git status.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  // Read Git Status
  let gitStatusContent: string;
  try {
    gitStatusContent = await dependencies.readGitStatus(
      config.workspacePath,
      signal,
    );
  } catch (error) {
    const cancelled = signal?.aborted === true;

    return {
      status: cancelled ? "cancelled" : "failed",
      steps: [
        ...steps,
        {
          step: "read_git_status",
          status: cancelled ? "cancelled" : "failed",
          message: cancelled
            ? "Git status reading was cancelled."
            : "Git status could not be read. Check Git availability and the configured workspace.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  if (signal?.aborted) {
    return {
      status: "cancelled",
      steps: [
        ...steps,
        {
          step: "read_git_status",
          status: "cancelled",
          message: "Git status reading was cancelled.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  const gitSummary = parseGitStatus(gitStatusContent);
  if (gitSummary === undefined) {
    return {
      status: "failed",
      steps: [
        ...steps,
        {
          step: "read_git_status",
          status: "failed",
          message:
            "Git status could not be summarized. The output was invalid or contained unsupported entries, such as merge conflicts.",
        },
        {
          step: "prepare_briefing",
          status: "skipped",
          message: "Briefing preparation was skipped.",
        },
      ],
    };
  }

  steps.push({
    step: "read_git_status",
    status: "completed",
    message: "Git status was read and summarized.",
  });

  //   Prepare Briefing
  const checkpoint = parseProjectCheckpoint(checkpointContent);
  if (checkpoint === undefined) {
    return {
      status: "failed",
      steps: [
        ...steps,
        {
          step: "prepare_briefing",
          status: "failed",
          message:
            "The project checkpoint is invalid. The briefing requires four nonempty sections with no duplicate required headings.",
        },
      ],
    };
  }

  const briefing = `${request?.goal ? `Session goal: ${request.goal}\n\n` : ""}${handoff ? `Saved handoff:\n${handoff.content}\n\n` : ""}${buildGitStatusBriefing(gitSummary)}\n\n${buildCheckpointBriefing(checkpoint)}`;

  steps.push({
    status: "completed",
    step: "prepare_briefing",
    message: "The coding-session briefing was prepared.",
  });

  return {
    status: "completed",
    steps,
    briefing,
  };
};
