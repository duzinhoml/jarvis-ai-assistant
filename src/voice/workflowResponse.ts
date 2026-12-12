import type { WorkflowClientOutcome } from "../workflows/runTypes.js";

export const buildWorkflowResponse = (
  outcome: WorkflowClientOutcome,
): string | undefined => {
  switch (outcome.status) {
    case "busy":
      return "A coding-session workflow is already running, Sir. You can check its status on the workflow page.";
    case "unavailable":
      return "The workflow service is unavailable, Sir. Start the JARVIS web server and try again.";
    case "unconfirmed":
      return "I couldn't confirm the workflow outcome, Sir. Check the workflow page before trying again.";
    case "cancelled":
      return undefined;
    case "finished": {
      const run = outcome.run;
      if (run.status === "cancelled") return undefined;
      if (run.status === "running")
        return "I couldn't confirm the workflow outcome, Sir. Check the workflow page before trying again.";

      const result = run.result;
      if (run.status === "completed" && result?.briefing?.trim().length) {
        return `The workspace-opening request was accepted, Sir. ${result.briefing}`;
      } else {
        const failedStep = result?.steps.find((step) => {
          return step.status === "failed";
        });

        const reason =
          failedStep?.message || run.message || "No briefing was produced.";

        return `I couldn't finish preparing your coding session, Sir. ${reason}`;
      }
    }
  }
};
