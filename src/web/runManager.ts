import { randomUUID } from "node:crypto";
import type { WorkflowRun, WorkflowExecutor } from "./types.js";

export const createWorkflowRunManager = (execute: WorkflowExecutor) => {
  let currentRun: WorkflowRun | undefined = undefined;
  let activeController: AbortController | undefined = undefined;

  const getCurrentRun = (): WorkflowRun | undefined => {
    return currentRun === undefined ? undefined : structuredClone(currentRun);
  };

  const executeRun = async (
    run: WorkflowRun,
    controller: AbortController,
  ): Promise<void> => {
    try {
      const result = await execute(controller.signal);

      if (currentRun !== run || activeController !== controller) return;
      if (controller.signal.aborted || result.status === "cancelled") {
        run.status = "cancelled";
        run.result = {
          status: "cancelled",
          steps: structuredClone(result.steps),
        };
        return;
      }

      run.status = result.status;
      run.result = structuredClone(result);
    } catch (error) {
      if (currentRun !== run || activeController !== controller) return;

      run.status = controller.signal.aborted ? "cancelled" : "failed";
      run.message =
        run.status === "cancelled"
          ? "The workflow was cancelled. Some actions may already have completed."
          : "The workflow stopped unexpectedly. Step outcomes could not be confirmed.";
    } finally {
      if (activeController === controller) activeController = undefined;
    }
  };

  const startRun = (): WorkflowRun | undefined => {
    if (activeController !== undefined) return undefined;

    const controller = new AbortController();
    activeController = controller;

    const run: WorkflowRun = { id: randomUUID(), status: "running" };
    currentRun = run;

    const snapshot = structuredClone(run);
    void executeRun(run, controller);

    return snapshot;
  };

  const cancelRun = (id: string): boolean => {
    if (
      id !== currentRun?.id ||
      !activeController ||
      currentRun.status !== "running"
    ) {
      return false;
    }

    activeController.abort();
    return true;
  };

  return { getCurrentRun, startRun, cancelRun };
};
