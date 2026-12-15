import type { CelticsDraftRun } from "./runTypes.js";
import type { CelticsDraftWorkflowOutcome } from "./types.js";

export const createCelticsDraftRunManager = (
  execute: (signal: AbortSignal) => Promise<CelticsDraftWorkflowOutcome>,
) => {
  const runs = new Map<string, CelticsDraftRun>();
  let currentRun: CelticsDraftRun | undefined = undefined;
  let activeController: AbortController | undefined = undefined;

  const getRun = (id: string) => {
    return structuredClone(runs.get(id));
  };

  const getCurrentRun = () => {
    return structuredClone(currentRun);
  };

  const executeRun = async (
    run: CelticsDraftRun,
    controller: AbortController,
  ): Promise<void> => {
    try {
      const outcome = await execute(controller.signal);
      if (currentRun !== run || activeController !== controller) return;

      if (controller.signal.aborted) {
        run.status = "cancelled";
        run.message =
          "The Celtics draft request was cancelled. A draft may already have been saved.";
      } else {
        run.status = "completed";
        run.outcome = structuredClone(outcome);
      }
    } catch (error) {
      console.error("[celtics-draft-failure]", {
        runId: run.id,
        category:
          error instanceof Error && error.name === "TimeoutError"
            ? "timeout"
            : error instanceof Error && error.name === "AbortError"
              ? "aborted"
              : error instanceof TypeError
                ? "type_or_network_error"
                : "other_error",
        cancellationRequested: controller.signal.aborted,
      });

      if (currentRun !== run || activeController !== controller) return;

      if (controller.signal.aborted) {
        run.status = "cancelled";
        run.message =
          "The Celtics draft request was cancelled. A draft may already have been saved.";
      } else {
        run.status = "failed";
        run.message =
          "The Celtics draft could not be prepared. No result was confirmed.";
      }
    } finally {
      if (activeController === controller) activeController = undefined;
    }
  };

  const startRun = (id: string): CelticsDraftRun | undefined => {
    if (runs.has(id)) {
      return getRun(id);
    }

    if (activeController) return undefined;

    const controller: AbortController = new AbortController();
    const run: CelticsDraftRun = { id, status: "running" };

    activeController = controller;
    currentRun = run;
    retainRun(run);

    const snapshot = structuredClone(run);

    void executeRun(run, controller);

    return snapshot;
  };

  const cancelRun = (id: string): boolean => {
    if (
      id !== currentRun?.id ||
      currentRun.status !== "running" ||
      !activeController
    ) {
      return false;
    }

    activeController.abort();
    return true;
  };

  const retainRun = (run: CelticsDraftRun) => {
    runs.set(run.id, run);

    for (const [id, storedRun] of runs) {
      if (runs.size <= 20) break;
      if (storedRun.status !== "running") runs.delete(id);
    }
  };

  return { getRun, getCurrentRun, startRun, cancelRun };
};
