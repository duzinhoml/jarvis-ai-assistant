import { randomUUID } from "node:crypto";
import type { WorkflowRun, WorkflowExecutor } from "./types.js";
import type {
  WorkflowAdmission,
  CodingSessionRequest,
} from "../workflows/runTypes.js";

const MAX_RETAINED_RUNS: number = 20;

export const createWorkflowRunManager = (execute: WorkflowExecutor) => {
  const runs = new Map<string, WorkflowRun>();
  const serviceId = randomUUID();
  let sequence = 0;
  let currentRun: WorkflowRun | undefined = undefined;
  let activeController: AbortController | undefined = undefined;

  const getAdmissionState = () => ({ serviceId, sequence });

  const retainRun = (run: WorkflowRun) => {
    runs.set(run.id, run);
    for (const [id, stored] of runs) {
      if (runs.size <= MAX_RETAINED_RUNS) break;
      if (stored.status !== "running") runs.delete(id);
    }
  };

  const getRun = (id: string): WorkflowRun | undefined => {
    const storedRun = runs.get(id);

    return storedRun ? structuredClone(storedRun) : undefined;
  };

  const getCurrentRun = (): WorkflowRun | undefined => {
    return currentRun === undefined ? undefined : structuredClone(currentRun);
  };

  const executeRun = async (
    run: WorkflowRun,
    controller: AbortController,
  ): Promise<void> => {
    try {
      const result = await execute(
        controller.signal,
        structuredClone(run.request),
      );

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

  const startRun = (
    admission?: WorkflowAdmission,
    request?: CodingSessionRequest,
  ): WorkflowRun | undefined => {
    if (admission) {
      if (admission.serviceId !== serviceId) return undefined;

      const existing = runs.get(admission.id);
      if (existing) return structuredClone(existing);
      if (admission.sequence !== sequence) return undefined;
    }
    if (activeController !== undefined) return undefined;

    sequence++;

    const controller = new AbortController();
    activeController = controller;

    const run: WorkflowRun = {
      id: admission?.id ?? randomUUID(),
      status: "running",
    };

    if (request !== undefined) {
      run.request = structuredClone(request);
    }

    currentRun = run;

    retainRun(run);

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

  const cancelAdmission = (admission: WorkflowAdmission): boolean => {
    if (admission.serviceId !== serviceId) return false;

    const existing = runs.get(admission.id);
    if (existing)
      return existing.status !== "running" || cancelRun(admission.id);

    if (admission.sequence < sequence) return true;
    if (admission.sequence !== sequence) return false;

    sequence++;
    const cancelled: WorkflowRun = {
      id: admission.id,
      status: "cancelled",
      message: "The workflow request was cancelled before execution.",
      result: { status: "cancelled", steps: [] },
    };

    retainRun(cancelled);
    if (!activeController) currentRun = cancelled;

    return true;
  };

  return {
    getRun,
    getCurrentRun,
    startRun,
    cancelRun,
    getAdmissionState,
    cancelAdmission,
  };
};
