import type { WorkflowRun } from "./runTypes.js";
import { parseCodingSessionRequest } from "./sessionRequest.js";

export const parseWorkflowRun = (input: unknown): WorkflowRun | undefined => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return undefined;
  }

  const statuses = ["running", "completed", "failed", "cancelled"];
  const stepIds = [
    "open_workspace",
    "read_checkpoint",
    "read_git_status",
    "prepare_briefing",
  ];
  const stepStatuses = ["completed", "failed", "cancelled", "skipped"];

  const record = input as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    !record.id.match(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    ) ||
    typeof record.status !== "string" ||
    !statuses.includes(record.status)
  ) {
    return undefined;
  }

  if (record.message !== undefined && typeof record.message !== "string") {
    return undefined;
  }

  if (record.request !== undefined) {
    const parsedRequest = parseCodingSessionRequest(record.request);
    if (parsedRequest === null) return undefined;
  }

  if (record.result !== undefined) {
    if (
      record.result === null ||
      typeof record.result !== "object" ||
      Array.isArray(record.result)
    ) {
      return undefined;
    }

    const result = record.result as Record<string, unknown>;
    if (
      typeof result.status !== "string" ||
      result.status === "running" ||
      result.status !== record.status
    ) {
      return undefined;
    }

    if (!Array.isArray(result.steps)) return undefined;
    if (result.briefing !== undefined) {
      if (typeof result.briefing !== "string") return undefined;
    }

    for (const resultStep of result.steps) {
      if (
        resultStep === null ||
        typeof resultStep !== "object" ||
        Array.isArray(resultStep)
      ) {
        return undefined;
      }

      const step = resultStep as Record<string, unknown>;
      if (typeof step.step !== "string" || !stepIds.includes(step.step)) {
        return undefined;
      }

      if (
        typeof step.status !== "string" ||
        !stepStatuses.includes(step.status)
      ) {
        return undefined;
      }

      if (typeof step.message !== "string") return undefined;
    }

    if (record.status === "completed") {
      if (
        typeof result.briefing !== "string" ||
        !result.briefing.trim().length
      ) {
        return undefined;
      }

      if (
        result.steps.some((step) => {
          return step.status !== "completed";
        })
      ) {
        return undefined;
      }
    }
  }

  if (record.status === "completed" && record.result === undefined) {
    return undefined;
  }

  return structuredClone(record) as WorkflowRun;
};
