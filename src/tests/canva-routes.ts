import { test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleCanvaRequest } from "../canva/routes.js";
import type { CanvaService } from "../canva/service.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";

const origin = "http://127.0.0.1:3210";
function harness() {
  let starts = 0, lookups = 0, callbacks = 0;
  const service: CanvaService = {
    diagnose: async () => ({ ready: true, checks: [], availableToolNames: [] }),
    status: async () => ({ connection: "connected", busy: false, records: [] }),
    beginAuthorization: async () => { starts++; return { authorizationUrl: "https://www.canva.com/oauth/authorize" }; },
    finishAuthorization: async () => { callbacks++; return true; },
    disconnect: async () => {}, close: async () => {},
    prepareEditorCopy: async () => ({ draftId: "espn-123", status: "copy_ready", message: "Copy ready" }),
  };
  const draft = { id: "espn-123", game: {
    provider: "espn", gameId: "123", status: "final", startsAt: "2026-12-15T00:30:00.000Z", overtimePeriods: 0,
    homeTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 134 },
    awayTeam: { id: "27", displayName: "Washington Wizards", abbreviation: "WSH", score: 103 },
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-15T12:00:00.000Z",
  }, caption: "test", createdAt: "2026-12-15T12:00:00.000Z" } as CelticsFinalScoreDraft;
  const request = async (path: string, method = "GET", body: unknown = {}, headers: Record<string, string> = {}) => {
    const output = { status: 200, headers: {} as Record<string, string>, text: "", json: undefined as unknown };
    const response = {
      setHeader: (name: string, value: string) => { output.headers[name] = value; },
      set statusCode(value: number) { output.status = value; },
      end: (value: string) => { output.text = value; },
    } as unknown as ServerResponse;
    const incoming = { url: path, method, headers: {
      host: "127.0.0.1:3210", ...(method === "POST" ? { origin, "x-jarvis-request": "workflow" } : {}), ...headers,
    } } as IncomingMessage;
    const handled = await handleCanvaRequest(incoming, response, origin, service,
      async id => { lookups++; return id === draft.id ? draft : undefined; },
      async () => JSON.stringify(body),
      (_response, status, value) => { output.status = status; output.json = value; },
    );
    return { ...output, handled };
  };
  return { service, request, counts: () => ({ starts, lookups, callbacks }) };
}

test("Canva routes expose status without authorizing or copying, and reject remote hosts and cross-origin writes", async () => {
  const h = harness();
  assert.equal((await h.request("/api/canva/status")).status, 200);
  assert.equal((await h.request("/api/canva/diagnostics")).status, 200);
  assert.equal((await h.request("/api/canva/connect", "POST", {}, { host: "mac.example.ts.net" })).status, 403);
  assert.equal((await h.request("/api/canva/connect", "POST", {}, { origin: "https://attacker.example" })).status, 403);
  assert.deepEqual(h.counts(), { starts: 0, lookups: 0, callbacks: 0 });
  assert.equal((await h.request("/api/canva/connect", "POST")).status, 200);
  assert.equal(h.counts().starts, 1);
});

test("Canva preparation reads a saved game by ID instead of accepting supplied scores or SVG", async () => {
  const h = harness();
  assert.equal((await h.request("/api/canva/prepare", "POST", { draftId: "espn-123", game: { score: 444 } })).status, 400);
  assert.equal(h.counts().lookups, 0);
  assert.equal((await h.request("/api/canva/prepare", "POST", { draftId: "espn-123" })).status, 202);
  assert.equal((await h.request("/api/canva/prepare", "POST", { draftId: "espn-999" })).status, 404);
  assert.equal((await h.request("/api/canva/save", "POST", { draftId: "espn-123" })).status, 404);
  assert.equal((await h.request("/api/canva/discard", "POST", { draftId: "espn-123" })).status, 404);
});

test("Canva callback renders no authorization parameters, and upstream errors are redacted", async () => {
  const h = harness();
  const result = await h.request("/canva/oauth/callback?code=synthetic-private-code&state=synthetic-state");
  assert.equal(result.status, 200);
  assert.doesNotMatch(result.text, /synthetic-private-code|synthetic-state/);
  assert.equal(result.headers["Referrer-Policy"], "no-referrer");
  h.service.beginAuthorization = async () => { throw new Error("Synthetic private upstream request details"); };
  const failed = await h.request("/api/canva/connect", "POST");
  assert.equal(failed.status, 409);
  assert.doesNotMatch(JSON.stringify(failed.json), /private upstream/);
  assert.equal((await h.request("/api/run")).handled, false);
});

 test("Canva editor data comes only from a saved draft and performs no Canva mutation", async () => {
  const h = harness();
  const result = await h.request("/api/canva/editor-data", "POST", { draftId: "espn-123" });
  assert.equal(result.status, 200);
  const body = result.json as { templateId: string; text: { boston: string; opponent: string; nickname: string; date: string }; sourceUrl: string };
  assert.equal(body.templateId, "DAHd6Ub6LWo");
  assert.deepEqual(body.text, { gameId: "123", boston: "134", opponent: "103", nickname: "WIZARDS", date: "DEC 14, 2026", status: "FINAL" });
  assert.equal(body.sourceUrl, "https://www.espn.com/nba/game/_/gameId/123");
  assert.deepEqual(h.counts(), { starts: 0, lookups: 1, callbacks: 0 });
  assert.equal((await h.request("/api/canva/editor-data", "POST", { draftId: "espn-123", text: { boston: "999" } })).status, 400);
  assert.equal((await h.request("/api/canva/editor-data", "POST", { draftId: "espn-123" }, { origin: "https://other.example" })).status, 403);
  assert.equal((await h.request("/api/canva/editor-data", "POST", { draftId: "espn-999" })).status, 404);
});
