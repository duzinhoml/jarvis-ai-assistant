import type { CelticsDraftClientOutcome, CelticsDraftRun } from "./runTypes.js";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { parseCelticsDraftRun } from "./runSnapshot.js";

const CELTICS_SERVICE_ORIGIN = "http://127.0.0.1:3210";

const parseEnvelopeRun = (data: unknown): CelticsDraftRun | undefined => {
  if (
    typeof data !== "object" ||
    data === null ||
    Array.isArray(data) ||
    !("run" in data)
  ) {
    return undefined;
  }

  return parseCelticsDraftRun(data.run);
};

const recoverOwnedRun = async (
  id: string,
): Promise<CelticsDraftRun | undefined> => {
  try {
    const response = await fetch(
      `${CELTICS_SERVICE_ORIGIN}/api/celtics/run/${id}`,
      {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }

    const data = await response.json();
    const parsedRun = parseEnvelopeRun(data);
    if (parsedRun === undefined) return undefined;

    return parsedRun.id === id ? parsedRun : undefined;
  } catch (error) {
    return undefined;
  }
};

const cancelOwnedRun = async (id: string): Promise<boolean> => {
  try {
    const response = await fetch(
      `${CELTICS_SERVICE_ORIGIN}/api/celtics/run/${id}/cancel`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          origin: CELTICS_SERVICE_ORIGIN,
          "x-jarvis-request": "workflow",
        },
      },
    );

    await response.body?.cancel();

    return response.ok;
  } catch (error) {
    return false;
  }
};

export const requestCelticsDraft = async (
  signal?: AbortSignal,
): Promise<CelticsDraftClientOutcome> => {
  if (signal?.aborted) return { status: "cancelled" };

  const requestId = randomUUID();
  let run: CelticsDraftRun | undefined;
  const timeoutSignal = AbortSignal.timeout(5000);

  try {
    const response = await fetch(`${CELTICS_SERVICE_ORIGIN}/api/celtics/run`, {
      method: "POST",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
      headers: {
        origin: CELTICS_SERVICE_ORIGIN,
        "x-jarvis-request": "workflow",
        "x-jarvis-run-id": requestId,
      },
    });

    if (response.status === 409) {
      await response.body?.cancel();
      return { status: "busy" };
    }

    if (response.status !== 202) {
      await response.body?.cancel();
      return { status: "unavailable" };
    }

    const data = await response.json();
    run = parseEnvelopeRun(data);
    if (run === undefined || run.id !== requestId)
      return { status: "unavailable" };
  } catch (error) {
    if (signal?.aborted) {
      await cancelOwnedRun(requestId);
      return { status: "cancelled" };
    }

    run = await recoverOwnedRun(requestId);
    if (run === undefined) return { status: "unavailable" };
  }

  if (signal?.aborted) {
    await cancelOwnedRun(requestId);
    return { status: "cancelled" };
  }

  const deadline = Date.now() + 30_000;

  try {
    while (run.status === "running") {
      signal?.throwIfAborted();

      if (Date.now() >= deadline) {
        await cancelOwnedRun(requestId);
        return { status: "unavailable" };
      }

      await delay(500, undefined, { signal });
      run = await recoverOwnedRun(requestId);
      signal?.throwIfAborted();

      if (run === undefined) return { status: "unavailable" };
    }
  } catch (error) {
    if (signal?.aborted) {
      await cancelOwnedRun(requestId);
      return { status: "cancelled" };
    }

    return { status: "unavailable" };
  }

  return { status: "finished", run };
};
