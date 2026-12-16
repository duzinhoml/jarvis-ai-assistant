import {
  createServer,
  type ServerResponse,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import type {
  CodingSessionRequest,
  WorkflowAdmission,
} from "../workflows/runTypes.js";
import type { createWorkflowRunManager } from "./runManager.js";
import { renderWorkflowPage } from "./page.js";
import { readFileSync } from "node:fs";
import { parseCodingSessionBody } from "../workflows/sessionRequest.js";
import type { createCodingSessionHandoffStore } from "../workflows/handoffStore.js";
import { parseHandoffSaveBody } from "../workflows/handoffValidation.js";
import type { CodingSessionHandoffSaveRequest } from "../workflows/handoffTypes.js";
import type { createCelticsDraftRunManager } from "../celtics/runManager.js";
import type { createCelticsDraftService } from "../celtics/service.js";
import type { CanvaService } from "../canva/service.js";

type CodingSessionHandoffStore = ReturnType<
  typeof createCodingSessionHandoffStore
>;

type WorkflowRunManager = ReturnType<typeof createWorkflowRunManager>;

type CelticsServerDependencies = {
  manager: ReturnType<typeof createCelticsDraftRunManager>;
  service: ReturnType<typeof createCelticsDraftService>;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const readAdmission = (
  headers: IncomingHttpHeaders,
): WorkflowAdmission | null | undefined => {
  const id = headers["x-jarvis-run-id"];
  const serviceId = headers["x-jarvis-service-id"];
  const rawSequence = headers["x-jarvis-sequence"];
  if (id === undefined && serviceId === undefined && rawSequence === undefined)
    return undefined;
  if (
    typeof id !== "string" ||
    !uuidPattern.test(id) ||
    typeof serviceId !== "string" ||
    !uuidPattern.test(serviceId) ||
    typeof rawSequence !== "string" ||
    !/^(0|[1-9][0-9]*)$/.test(rawSequence) ||
    !Number.isSafeInteger(Number(rawSequence))
  ) {
    return null;
  }

  return { id, serviceId, sequence: Number(rawSequence) };
};

const sendJson = (
  response: ServerResponse,
  statusCode: number,
  body: unknown,
): void => {
  response.statusCode = statusCode;

  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  response.end(JSON.stringify(body));
};

const readRequestBody = async (
  request: IncomingMessage,
  maxBytes: number = 2048,
): Promise<string> => {
  let totalBytes: number = 0;
  let chunks: Buffer[] = [];
  let tooLarge: boolean = false;

  return new Promise<string>((resolve, reject) => {
    request.on("data", (chunk: Buffer) => {
      if (tooLarge) return;

      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(new Error(`The request body exceeds ${maxBytes} bytes.`));
        return;
      }

      chunks.push(chunk);
    });

    request.on("end", () => {
      if (!tooLarge) {
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });

    request.on("error", (error) => {
      reject(error);
    });

    request.on("aborted", () => {
      reject(new Error("The coding-session request was aborted."));
    });
  });
};

export const createWorkflowServer = (
  manager: WorkflowRunManager,
  expectedOrigin: string,
  isShuttingDown: () => boolean = () => false,
  remoteOrigin?: string,
  handoffStore?: CodingSessionHandoffStore,
  celtics?: CelticsServerDependencies,
  canva?: { service: CanvaService; handle: typeof import("../canva/routes.js").handleCanvaRequest },
) => {
  const originUrl = new URL(expectedOrigin);

  if (originUrl.protocol !== "http:" || originUrl.hostname !== "127.0.0.1") {
    throw new Error(
      "The workflow server requires an HTTP origin on 127.0.0.1.",
    );
  }

  if (expectedOrigin !== originUrl.origin) {
    throw new Error(
      "The workflow origin must contain only the scheme, host, and port.",
    );
  }

  if (!originUrl.port || !Number(originUrl.port)) {
    throw new Error(
      "The workflow origin requires an explicit port between 1 and 65535.",
    );
  }

  const expectedHost = originUrl.host;

  const originByHost = new Map<string, string>([
    [expectedHost, expectedOrigin],
  ]);

  if (remoteOrigin !== undefined) {
    const remoteUrl = new URL(remoteOrigin);
    if (
      remoteUrl.protocol !== "https:" ||
      !remoteUrl.hostname.endsWith(".ts.net") ||
      remoteUrl.port !== ""
    ) {
      throw new Error(
        "The remote workflow origin requires HTTPS on a Tailscale hostname using the default port.",
      );
    }

    if (remoteOrigin !== remoteUrl.origin) {
      throw new Error(
        "The remote workflow origin must contain only the scheme and hostname.",
      );
    }

    originByHost.set(remoteUrl.host, remoteOrigin);
  }

  const clientScript = readFileSync(
    new URL("./client.js", import.meta.url),
    "utf8",
  );

  return createServer(async (request, response) => {
    const requestOrigin = originByHost.get(request.headers.host ?? "");

    if (requestOrigin === undefined) {
      sendJson(response, 403, { error: "This host is not allowed." });
      return;
    }

    if (isShuttingDown()) {
      response.setHeader("Connection", "close");
      sendJson(response, 503, {
        error: "The workflow server is shutting down.",
      });
      return;
    }

    if (request.method === "POST") {
      if (request.headers.origin !== requestOrigin) {
        sendJson(response, 403, {
          error: "This request origin is not allowed",
        });
        return;
      }

      if (request.headers["x-jarvis-request"] !== "workflow") {
        sendJson(response, 403, {
          error: "The workflow request header is required",
        });
        return;
      }
    }

    if (request.method === "GET" && request.url === "/") {
      response.statusCode = 200;

      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");

      response.end(renderWorkflowPage());
      return;
    }

    if (request.method === "GET" && request.url === "/client.js") {
      response.statusCode = 200;

      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");

      response.end(clientScript);
      return;
    }

    if (request.method === "GET" && request.url === "/canva-client.js") {
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.end(readFileSync(new URL("./canva-client.js", import.meta.url), "utf8"));
      return;
    }

    if (canva && await canva.handle(request, response, expectedOrigin, canva.service,
      celtics?.service.getById, readRequestBody, sendJson)) return;

    if (request.method === "GET" && request.url === "/api/run") {
      sendJson(response, 200, {
        run: manager.getCurrentRun() ?? null,
        admission: manager.getAdmissionState(),
      });
      return;
    }

    if (request.method === "GET" && request.url === "/api/handoff") {
      if (!handoffStore) {
        sendJson(response, 503, {
          error: "Coding-session handoff storage is unavailable.",
        });
        return;
      }

      try {
        const snapshot = await handoffStore.loadSnapshot();
        sendJson(response, 200, snapshot);
        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The saved coding-session handoff could not be loaded.",
        });
        return;
      }
    }

    if (request.method === "GET" && request.url === "/api/celtics/run") {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      sendJson(response, 200, {
        run: celtics.manager.getCurrentRun() ?? null,
      });

      return;
    }

    const runId = request.url?.match(/^\/api\/celtics\/run\/([^/]+)$/)?.[1];

    if (request.method === "GET" && runId !== undefined) {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      if (!uuidPattern.test(runId)) {
        sendJson(response, 400, { error: "The Celtics run ID is invalid." });
        return;
      }
      const run = celtics.manager.getRun(runId);

      if (run !== undefined) {
        sendJson(response, 200, { run });
        return;
      } else {
        sendJson(response, 404, {
          error: "The requested Celtics draft run is unavailable.",
        });
        return;
      }
    }

    if (request.method === "GET" && request.url === "/api/celtics/drafts") {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      try {
        const drafts = await celtics.service.list();
        sendJson(response, 200, { drafts });
        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The saved Celtics drafts could not be loaded.",
        });
        return;
      }
    }

    const draftId = request.url?.match(
      /^\/api\/celtics\/drafts\/([^/]+)$/,
    )?.[1];

    if (request.method === "GET" && draftId !== undefined) {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      if (!draftId?.match(/^espn-[0-9]+$/)) {
        sendJson(response, 400, { error: "The Celtics draft ID is invalid." });
        return;
      }

      try {
        const draft = await celtics.service.getById(draftId);
        if (draft !== undefined) sendJson(response, 200, { draft });
        else {
          sendJson(response, 404, {
            error: "The requested Celtics draft is unavailable.",
          });
        }

        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The saved Celtics draft could not be loaded.",
        });
        return;
      }
    }

    if (request.method === "POST" && request.url === "/api/celtics/run") {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      const requestedId = request.headers["x-jarvis-run-id"];
      if (typeof requestedId !== "string" || !uuidPattern.test(requestedId)) {
        sendJson(response, 400, { error: "The Celtics run ID is invalid." });
        return;
      }

      const run = celtics.manager.startRun(requestedId);
      if (run === undefined) {
        sendJson(response, 409, {
          error: "A Celtics draft request is already running.",
        });
        return;
      }

      sendJson(response, 202, { run });
      return;
    }

    const celticsCancelId = request.url?.match(
      /^\/api\/celtics\/run\/([^/]+)\/cancel$/,
    )?.[1];

    if (request.method === "POST" && celticsCancelId !== undefined) {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      if (!uuidPattern.test(celticsCancelId)) {
        sendJson(response, 400, { error: "The Celtics run ID is invalid." });
        return;
      }

      if (!celtics.manager.cancelRun(celticsCancelId)) {
        sendJson(response, 409, {
          error: "No matching Celtics draft request is running.",
        });
        return;
      }

      sendJson(response, 202, {
        run: celtics.manager.getRun(celticsCancelId),
        message:
          "Cancellation requested. Waiting for the Celtics draft request to stop.",
      });
      return;
    }

    const lookupRunId = request.url?.match(
      /^\/api\/run\/([0-9a-f-]{36})$/,
    )?.[1];

    if (request.method === "GET" && lookupRunId !== undefined) {
      const expectedService = request.headers["x-jarvis-service-id"];
      if (
        expectedService !== undefined &&
        expectedService !== manager.getAdmissionState().serviceId
      ) {
        sendJson(response, 412, {
          error:
            "The workflow service has restarted. Check its current status.",
        });

        return;
      }
      const run = manager.getRun(lookupRunId);
      run
        ? sendJson(response, 200, { run })
        : sendJson(response, 404, {
            error: "The requested workflow run is unavailable.",
          });

      return;
    }

    if (request.method === "POST" && request.url === "/api/run") {
      let parsedBody: CodingSessionRequest | null;

      try {
        const body = await readRequestBody(request);
        parsedBody = parseCodingSessionBody(body);
        if (parsedBody === null) {
          sendJson(response, 400, {
            error:
              "The coding-session request must contain only an optional goal of at most 300 characters.",
          });
          return;
        }
      } catch (error) {
        sendJson(response, 400, {
          error:
            "The coding-session request body could not be read or exceeded 2048 bytes.",
        });
        return;
      }

      if (isShuttingDown()) {
        sendJson(response, 503, {
          error: "The workflow server is shutting down.",
        });
        return;
      }

      const admission = readAdmission(request.headers);
      if (admission === null) {
        sendJson(response, 400, {
          error: "The workflow admission headers are invalid.",
        });
        return;
      }
      if (
        admission &&
        admission.serviceId !== manager.getAdmissionState().serviceId
      ) {
        sendJson(response, 412, {
          error:
            "The workflow service has restarted. Check its current status.",
        });
        return;
      }
      if (
        admission &&
        !manager.getRun(admission.id) &&
        admission.sequence !== manager.getAdmissionState().sequence
      ) {
        const busy = manager.getCurrentRun()?.status === "running";
        sendJson(response, busy ? 409 : 410, {
          error: busy
            ? "A workflow is already running"
            : "The workflow admission has expired. Check its current status.",
        });
        return;
      }
      const run = manager.startRun(admission ?? undefined, parsedBody);
      if (run === undefined) {
        sendJson(response, 409, { error: "A workflow is already running" });
        return;
      }

      sendJson(response, 202, { run });
      return;
    }

    if (request.method === "POST" && request.url === "/api/handoff") {
      if (!handoffStore) {
        sendJson(response, 503, {
          error: "Coding-session handoff storage is unavailable.",
        });
        return;
      }

      let parsedBody: CodingSessionHandoffSaveRequest | null;

      try {
        const body = await readRequestBody(request, 16384);

        parsedBody = parseHandoffSaveBody(body);
        if (parsedBody === null) {
          sendJson(response, 400, {
            error:
              "The handoff request requires content of between 1 and 2000 characters and a valid expected revision.",
          });
          return;
        }

        if (isShuttingDown()) {
          sendJson(response, 503, {
            error: "The workflow server is shutting down.",
          });
          return;
        }
      } catch (error) {
        sendJson(response, 400, {
          error:
            "The handoff request body could not be read or exceeded 16384 bytes.",
        });
        return;
      }

      try {
        const result = await handoffStore.saveIfCurrent(parsedBody);
        if (result.status === "saved") sendJson(response, 200, result.snapshot);
        else sendJson(response, 409, result.snapshot);

        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The coding-session handoff could not be saved.",
        });
        return;
      }
    }

    const cancelRunId = request.url?.match(
      /^\/api\/run\/([0-9a-f-]{36})\/cancel$/,
    )?.[1];

    if (request.method === "POST" && cancelRunId !== undefined) {
      const admission = readAdmission(request.headers);
      if (admission === null || (admission && admission.id !== cancelRunId)) {
        sendJson(response, 400, {
          error: "The workflow admission headers are invalid.",
        });
        return;
      }
      if (
        admission &&
        admission.serviceId !== manager.getAdmissionState().serviceId
      ) {
        sendJson(response, 412, {
          error:
            "The workflow service has restarted. Check its current status.",
        });
        return;
      }
      const result = admission
        ? manager.cancelAdmission(admission)
        : manager.cancelRun(cancelRunId);
      if (!result) {
        sendJson(response, 409, { error: "No matching workflow is running." });
        return;
      }

      sendJson(response, 202, {
        message: "Cancellation requested. Waiting for the workflow to stop.",
        run: admission
          ? (manager.getRun(admission.id) ?? null)
          : (manager.getCurrentRun() ?? null),
      });
      return;
    }

    sendJson(response, 404, {
      error: "Not found.",
    });
  });
};
