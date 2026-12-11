import { createServer, type ServerResponse } from "node:http";
import type { createWorkflowRunManager } from "./runManager.js";
import { renderWorkflowPage } from "./page.js";
import { readFileSync } from "node:fs";

type WorkflowRunManager = ReturnType<typeof createWorkflowRunManager>;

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

export const createWorkflowServer = (
  manager: WorkflowRunManager,
  expectedOrigin: string,
  isShuttingDown: () => boolean = () => false,
  remoteOrigin?: string,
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

  return createServer((request, response) => {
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

    if (request.method === "GET" && request.url === "/api/run") {
      sendJson(response, 200, { run: manager.getCurrentRun() ?? null });
      return;
    }

    if (request.method === "POST" && request.url === "/api/run") {
      const run = manager.startRun();
      if (run === undefined) {
        sendJson(response, 409, { error: "A workflow is already running" });
        return;
      }

      sendJson(response, 202, { run });
      return;
    }

    const cancelRunId = request.url?.match(
      /^\/api\/run\/([0-9a-f-]{36})\/cancel$/,
    )?.[1];

    if (request.method === "POST" && cancelRunId !== undefined) {
      const result = manager.cancelRun(cancelRunId);
      if (!result) {
        sendJson(response, 409, { error: "No matching workflow is running." });
        return;
      }

      sendJson(response, 202, {
        message: "Cancellation requested. Waiting for the workflow to stop.",
        run: manager.getCurrentRun() ?? null,
      });
      return;
    }

    sendJson(response, 404, {
      error: "Not found.",
    });
  });
};
