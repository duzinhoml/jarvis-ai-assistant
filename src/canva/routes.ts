import { buildEditorData } from "./editorData.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { CanvaService } from "./service.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";
import { CanvaWorkflowError } from "./errors.js";

type SendJson = (response: ServerResponse, status: number, body: unknown) => void;
export const handleCanvaRequest = async (
  request: IncomingMessage, response: ServerResponse, localOrigin: string, service: CanvaService | undefined,
  getDraft: ((id: string) => Promise<CelticsFinalScoreDraft | undefined>) | undefined,
  readBody: (request: IncomingMessage, maxBytes?: number) => Promise<string>, sendJson: SendJson,
): Promise<boolean> => {
  const path = new URL(request.url ?? "/", localOrigin);
  if (!path.pathname.startsWith("/api/canva/") && path.pathname !== "/canva/oauth/callback") return false;
  response.setHeader("Referrer-Policy", "no-referrer");
  // First version authorizes and creates copies only from this Mac, never through the phone proxy.
  if (request.headers.host !== new URL(localOrigin).host) {
    sendJson(response, 403, { error: "Connect and manage Canva from this Mac's local JARVIS page." }); return true;
  }
  if (!service) { sendJson(response, 503, { error: "The Canva service is unavailable." }); return true; }
  try {
    if (request.method === "GET" && path.pathname === "/api/canva/status") {
      sendJson(response, 200, await service.status()); return true;
    }
    if (request.method === "GET" && path.pathname === "/api/canva/diagnostics") {
      sendJson(response, 200, await service.diagnose()); return true;
    }
    if (request.method === "GET" && path.pathname === "/canva/oauth/callback") {
      const success = await service.finishAuthorization(path.searchParams);
      // Never render, log, echo, or redirect with the callback code/state.
      response.statusCode = success ? 200 : 400;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
      response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>JARVIS Canva connection</title><body><h1>${success ? "Canva connected" : "Canva connection not completed"}</h1><p>${success ? "Return to JARVIS to prepare your scorecard copy." : "The sign-in was declined, expired, or could not be verified. Start Connect Canva again from JARVIS."}</p><p><a href="/">Return to JARVIS</a></p></body></html>`);
      return true;
    }
    if (request.method !== "POST") { sendJson(response, 404, { error: "Not found." }); return true; }
    // Also enforce here, independently of the parent server's POST protection.
    if (request.headers.origin !== localOrigin || request.headers["x-jarvis-request"] !== "workflow") {
      sendJson(response, 403, { error: "This Canva request is not allowed." }); return true;
    }
    const allowedPaths = ["/api/canva/connect", "/api/canva/disconnect", "/api/canva/prepare", "/api/canva/editor-data"];
    if (!allowedPaths.includes(path.pathname)) { sendJson(response, 404, { error: "Not found." }); return true; }
    let body: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(await readBody(request, 1024));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
      body = value as Record<string, unknown>;
    } catch { sendJson(response, 400, { error: "The Canva request body is invalid or too large." }); return true; }
    if (path.pathname === "/api/canva/connect" || path.pathname === "/api/canva/disconnect") {
      if (Object.keys(body).length) { sendJson(response, 400, { error: "This Canva request requires an empty object." }); return true; }
      if (path.pathname.endsWith("/connect")) sendJson(response, 200, await service.beginAuthorization());
      else { await service.disconnect(); sendJson(response, 200, { disconnected: true }); }
      return true;
    }
    if (typeof body.draftId !== "string" || !/^espn-[0-9]+$/.test(body.draftId)) {
      sendJson(response, 400, { error: "Select a saved verified Celtics draft." }); return true;
    }
    if (path.pathname === "/api/canva/prepare" || path.pathname === "/api/canva/editor-data") {
      if (Object.keys(body).length !== 1 || !getDraft) { sendJson(response, 400, { error: "The Canva request must identify one saved Celtics draft." }); return true; }
      const draft = await getDraft(body.draftId);
      if (!draft) { sendJson(response, 404, { error: "The saved Celtics draft was not found." }); return true; }
      if (path.pathname === "/api/canva/editor-data") {
        sendJson(response, 200, buildEditorData(draft)); return true;
      }
      sendJson(response, 202, { record: await service.prepareEditorCopy(draft.game) }); return true;
    }

  } catch (error) {
    sendJson(response, 409, { error: error instanceof CanvaWorkflowError ? error.message : "The Canva request could not be completed. Refresh Canva status, check the connection, and confirm this game's approved layout is configured. No request was retried automatically." });
  }
  return true;
};
