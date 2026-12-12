import type {
  WorkflowAdmission,
  WorkflowClientOutcome,
  WorkflowRun,
} from "./runTypes.js";
import { parseWorkflowRun } from "./runSnapshot.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const WORKFLOW_SERVICE_ORIGIN = "http://127.0.0.1:3210";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const admissionHeaders = (admission: WorkflowAdmission) => ({
  Origin: WORKFLOW_SERVICE_ORIGIN,
  "x-jarvis-request": "workflow",
  "x-jarvis-run-id": admission.id,
  "x-jarvis-service-id": admission.serviceId,
  "x-jarvis-sequence": String(admission.sequence),
});

const parseEnvelopeRun = (data: unknown): WorkflowRun | undefined => {
  if (typeof data !== "object" || data === null || !("run" in data))
    return undefined;
  return parseWorkflowRun(data.run);
};

const cancelOwnedRun = async (
  admission: WorkflowAdmission,
): Promise<boolean> => {
  try {
    const response = await fetch(
      `${WORKFLOW_SERVICE_ORIGIN}/api/run/${admission.id}/cancel`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: admissionHeaders(admission),
      },
    );
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
};

const recoverOwnedRun = async (
  admission: WorkflowAdmission,
): Promise<WorkflowRun | undefined> => {
  try {
    const response = await fetch(
      `${WORKFLOW_SERVICE_ORIGIN}/api/run/${admission.id}`,
      {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: { "x-jarvis-service-id": admission.serviceId },
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }
    const run = parseEnvelopeRun(await response.json());
    return run?.id === admission.id ? run : undefined;
  } catch {
    return undefined;
  }
};

export const requestCodingSession = async (
  signal?: AbortSignal,
): Promise<WorkflowClientOutcome> => {
  if (signal?.aborted) return { status: "cancelled" };
  let admission: WorkflowAdmission;

  try {
    const timeout = AbortSignal.timeout(5000);
    const response = await fetch(`${WORKFLOW_SERVICE_ORIGIN}/api/run`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "error",
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: "unavailable" };
    }
    const data: unknown = await response.json();
    if (signal?.aborted) return { status: "cancelled" };
    if (
      typeof data !== "object" ||
      data === null ||
      !("run" in data) ||
      !("admission" in data)
    )
      return { status: "unavailable" };
    const state = data.admission;
    if (
      typeof state !== "object" ||
      state === null ||
      !("serviceId" in state) ||
      typeof state.serviceId !== "string" ||
      !uuidPattern.test(state.serviceId) ||
      !("sequence" in state) ||
      typeof state.sequence !== "number" ||
      !Number.isSafeInteger(state.sequence) ||
      state.sequence < 0
    )
      return { status: "unavailable" };
    if (data.run !== null) {
      const existing = parseWorkflowRun(data.run);
      if (!existing) return { status: "unavailable" };
      if (existing.status === "running") return { status: "busy" };
    }
    admission = {
      id: randomUUID(),
      serviceId: state.serviceId,
      sequence: state.sequence,
    };
  } catch {
    return { status: signal?.aborted ? "cancelled" : "unavailable" };
  }

  if (signal?.aborted) return { status: "cancelled" };
  let startedRun: WorkflowRun | undefined;
  try {
    const response = await fetch(`${WORKFLOW_SERVICE_ORIGIN}/api/run`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: admissionHeaders(admission),
    });
    if (response.status === 409) {
      await response.body?.cancel();
      return { status: signal?.aborted ? "cancelled" : "busy" };
    }
    if (response.ok) {
      const parsed = parseEnvelopeRun(await response.json());
      if (parsed?.id === admission.id) startedRun = parsed;
    } else await response.body?.cancel();
  } catch {}

  if (!startedRun) {
    if (!signal?.aborted) startedRun = await recoverOwnedRun(admission);
    if (!startedRun) {
      const accepted = await cancelOwnedRun(admission);
      return {
        status: signal?.aborted && accepted ? "cancelled" : "unconfirmed",
      };
    }
  }

  if (signal?.aborted) {
    const accepted = await cancelOwnedRun(admission);
    return { status: accepted ? "cancelled" : "unconfirmed" };
  }
  if (startedRun.status !== "running")
    return { status: "finished", run: startedRun };

  const monitorTimeout = AbortSignal.timeout(30000);
  const monitorSignal = signal
    ? AbortSignal.any([signal, monitorTimeout])
    : monitorTimeout;
  try {
    while (true) {
      monitorSignal.throwIfAborted();
      const response = await fetch(
        `${WORKFLOW_SERVICE_ORIGIN}/api/run/${admission.id}`,
        {
          method: "GET",
          redirect: "error",
          signal: AbortSignal.any([monitorSignal, AbortSignal.timeout(5000)]),
          headers: { "x-jarvis-service-id": admission.serviceId },
        },
      );
      monitorSignal.throwIfAborted();
      if (!response.ok) {
        await response.body?.cancel();
        return { status: "unconfirmed" };
      }
      const data: unknown = await response.json();
      monitorSignal.throwIfAborted();
      const parsed = parseEnvelopeRun(data);
      if (!parsed || parsed.id !== admission.id)
        return { status: "unconfirmed" };
      monitorSignal.throwIfAborted();
      if (parsed.status !== "running")
        return { status: "finished", run: parsed };
      await delay(250, undefined, { signal: monitorSignal });
    }
  } catch {
    if (monitorSignal.aborted) {
      const accepted = await cancelOwnedRun(admission);
      if (signal?.aborted && accepted) return { status: "cancelled" };
    }
    return { status: "unconfirmed" };
  }
};
