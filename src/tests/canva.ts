import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CanvaAuthProvider } from "../canva/auth.js";
import { buildCanvaGameText } from "../canva/scorecard.js";
import { CANVA_EDITOR_TEMPLATE_ID } from "../canva/config.js";
import { createCanvaService } from "../canva/service.js";
import { createCanvaRecordStore, type CanvaRecord } from "../canva/records.js";
import { createCanvaApi, type CanvaApi } from "../canva/api.js";
import { createCanvaConnection, type CanvaConnection } from "../canva/connection.js";
import { UnauthorizedError, OAuthError } from "@modelcontextprotocol/client";
import { canvaAuthDiagnostic } from "../canva/diagnostics.js";
import type { createCanvaClient } from "../canva/client.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

const game = (): VerifiedCelticsGame => ({
  provider: "espn", gameId: "401910107", status: "final", startsAt: "2026-12-15T00:30:00.000Z", overtimePeriods: 0,
  homeTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 134 },
  awayTeam: { id: "27", displayName: "Washington Wizards", abbreviation: "WSH", score: 103 },
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910107", verifiedAt: "2026-12-15T12:00:00.000Z",
});
// All authorization data below is synthetic, never loaded from the environment.
const auth = (now = () => 0) => new CanvaAuthProvider({ clientId: "synthetic-client", clientSecret: "synthetic-secret" }, now);
test("Canva auth diagnostics allow only fixed categories and omit private error details", () => {
  assert.deepEqual(canvaAuthDiagnostic("token_exchange", new OAuthError("invalid_client", "Synthetic private diagnostic")),
    { stage: "token_exchange", category: "invalid_client" });
  const result = canvaAuthDiagnostic("token_exchange", new OAuthError("untrusted-upstream-value", "Synthetic private diagnostic"));
  assert.deepEqual(result, { stage: "token_exchange", category: "authorization_failed" });
  assert.doesNotMatch(JSON.stringify(result), /upstream-value|private diagnostic/);
});

test("Canva text uses Boston first, nickname only, NY game date, and shared FINAL status", () => {
  const text = buildCanvaGameText(game());
  assert.deepEqual(text, { gameId: "401910107", boston: "134", opponent: "103", nickname: "WIZARDS", date: "DEC 14, 2026", status: "FINAL" });
  const input = game();
  [input.homeTeam, input.awayTeam] = [input.awayTeam, input.homeTeam];
  input.awayTeam.score = 99;
  assert.equal(buildCanvaGameText(input).boston, "99");
  for (const periods of [1, 2, 3]) {
    input.overtimePeriods = periods;
    assert.equal(buildCanvaGameText(input).status, "FINAL");
    assert.equal(input.overtimePeriods, periods);
  }
  assert.throws(() => buildCanvaGameText({ ...input, status: "live" } as unknown as VerifiedCelticsGame));
});

test("Canva OAuth validates state expiry, denial, duplicates, wrong state, and replay before token exchange", () => {
  let now = 0;
  const provider = auth(() => now);
  const state = provider.state();
  assert.equal(provider.acceptCallback(new URLSearchParams({ state: "wrong", code: "synthetic-code" })), false);
  assert.equal(provider.acceptCallback(new URLSearchParams(`state=${state}&state=${state}&code=synthetic-code`)), false);
  assert.equal(provider.acceptCallback(new URLSearchParams({ state, error: "access_denied" })), true);
  assert.equal(provider.acceptCallback(new URLSearchParams({ state, code: "synthetic-code" })), false);
  provider.clearPending();
  const expired = provider.state(); now = 600_000;
  assert.equal(provider.acceptCallback(new URLSearchParams({ state: expired, code: "synthetic-code" })), false);
});

test("Canva OAuth refuses external credential destinations and keeps tokens issuer-bound", () => {
  const provider = auth();
  assert.throws(() => provider.clientInformation({ issuer: "https://canva.com.attacker.example" }));
  assert.throws(() => provider.redirectToAuthorization(new URL("https://attacker.example")));
  assert.throws(() => provider.saveDiscoveryState({ authorizationServerUrl: "https://www.canva.com", authorizationServerMetadata: {
    issuer: "https://www.canva.com", authorization_endpoint: "https://www.canva.com/oauth/authorize",
    token_endpoint: "https://attacker.example/token", response_types_supported: ["code"],
  } }));
  provider.saveTokens({ access_token: "synthetic-token", token_type: "Bearer", issuer: "https://www.canva.com" });
  assert.equal(provider.tokens({ issuer: "https://another.canva.com" }), undefined);
  assert.ok(provider.tokens());
  provider.invalidateCredentials("all");
  assert.equal(provider.tokens(), undefined);
  assert.throws(() => provider.codeVerifier());
});

test("Canva connection is inert until Connect and rejects invalid or replayed callbacks", async () => {
  let sessions = 0, exchanges = 0, connections = 0, closes = 0;
  let pendingState = "";
  const makeSession: typeof createCanvaClient = provider => {
    sessions++;
    let started = false;
    return {
      client: {
        async connect() {
          assert.equal(started, false, "An SDK transport cannot be started twice");
          started = true;
          connections++;
          if (connections === 1) {
            pendingState = await provider.state!();
            await provider.saveCodeVerifier("synthetic-verifier");
            await provider.redirectToAuthorization(new URL("https://www.canva.com/oauth/authorize"));
            throw new UnauthorizedError();
          }
        },
        close: async () => { closes++; },
        listTools: async () => ({ tools: [] }),
      },
      transport: { finishAuth: async () => { exchanges++; } }, abort: () => {},
    } as unknown as ReturnType<typeof createCanvaClient>;
  };
  const connection = createCanvaConnection({ clientId: "synthetic-client", clientSecret: "synthetic-secret" }, makeSession);
  assert.equal(connection.status(), "disconnected"); assert.equal(sessions, 0);
  assert.ok((await connection.begin()).authorizationUrl);
  assert.equal(connection.status(), "authorizing");
  assert.equal(await connection.finish(new URLSearchParams({ state: "incorrect", code: "synthetic-code" })), false);
  assert.equal(exchanges, 0);
  assert.equal(await connection.finish(new URLSearchParams({ state: pendingState, code: "synthetic-code" })), true);
  assert.equal(connection.status(), "connected"); assert.equal(exchanges, 1);
  assert.equal(await connection.finish(new URLSearchParams({ state: pendingState, code: "synthetic-code" })), false);
  await connection.disconnect();
  assert.equal(connection.status(), "disconnected"); assert.equal(closes, 2);
  const unconfigured = createCanvaConnection(undefined, makeSession);
  await assert.rejects(unconfigured.begin(), /not configured/);
  assert.equal(sessions, 2);
});

test("shutdown aborts an in-flight Canva authorization and cannot reconnect after closing", async () => {
  let aborted = 0;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const makeSession: typeof createCanvaClient = () => ({
    client: { connect: async () => { ready(); await pending; }, close: async () => {} },
    transport: {}, abort: () => { aborted++; finish(); },
  }) as unknown as ReturnType<typeof createCanvaClient>;
  const connection = createCanvaConnection({ clientId: "synthetic-client", clientSecret: "synthetic-secret" }, makeSession);
  const rejected = assert.rejects(connection.begin(), /could not start/);
  await started;
  await connection.close();
  await rejected;
  assert.equal(aborted, 1);
  assert.equal(connection.status(), "disconnected");
});

function harness(initial: CanvaRecord[] = []) {
  let stored = structuredClone(initial), copies = 0, failCopy = false, failCheck = false, failSave = false;
  const usedTemplates: string[] = [];
  const connection: CanvaConnection = {
    status: () => "connected", begin: async () => ({}), finish: async () => true,
    disconnect: async () => {}, close: async () => {}, tools: async () => [], call: async () => { throw new Error("Unexpected network request"); },
  };
  const api: CanvaApi = {
    diagnose: async () => { if (failCheck) throw new Error("Synthetic capability failure"); return { ready: true, checks: [{ operation: "copy-design", available: true }], availableToolNames: ["copy-design"] }; },
    copy: async templateId => { copies++; usedTemplates.push(templateId); if (failCopy) throw new Error("Synthetic lost acknowledgement"); return { id: "synthetic-copy", editUrl: "https://www.canva.com/design/synthetic-copy/edit" }; },
  };
  const store = { load: async () => structuredClone(stored), save: async (records: CanvaRecord[]) => {
    if (failSave) throw new Error("Synthetic journal failure"); stored = structuredClone(records);
  } };
  const create = () => createCanvaService({ connection, api, store });
  const service = create();
  const settled = async () => {
    for (let i = 0; i < 100; i++) { if (!(await service.status()).busy) return; await new Promise<void>(resolve => setImmediate(resolve)); }
    throw new Error("Test did not settle");
  };
  return { service, create, settled, usedTemplates, get copies() { return copies; },
    failCopy: () => { failCopy = true; }, setCheckFailure: (value: boolean) => { failCheck = value; }, failSave: () => { failSave = true; },
  };
}

test("copy-only preparation reuses one record across restart without exposing editing operations", async () => {
  const h = harness();
  await h.service.prepareEditorCopy(game()); await h.settled();
  const record = (await h.service.status()).records[0]!;
  assert.equal(record.status, "copy_ready");
  assert.deepEqual(h.usedTemplates, [CANVA_EDITOR_TEMPLATE_ID]);
  assert.equal(h.copies, 1); assert.equal("prepare" in h.service, false); assert.equal("finalize" in h.service, false);
  assert.equal("reviewId" in record, false); assert.equal("fingerprint" in record, false);
  assert.match(record.message, /has not been filled or reviewed/);
  await h.service.prepareEditorCopy(game());
  assert.equal((await h.create().prepareEditorCopy(game())).status, "copy_ready");
  assert.equal(h.copies, 1);
  const changed = game(); changed.homeTeam.score++;
  await assert.rejects(h.service.prepareEditorCopy(changed), /facts have changed/);
});

test("uncertain copy response never creates an automatic second copy, including after restart", async () => {
  const h = harness(); h.failCopy();
  await h.service.prepareEditorCopy(game()); await h.settled();
  assert.equal((await h.service.status()).records[0]!.status, "needs_review");
  await h.service.prepareEditorCopy(game());
  await h.create().prepareEditorCopy(game());
  assert.equal(h.copies, 1);
});

test("capability and reservation failures happen before any copy request", async () => {
  const h = harness(); h.setCheckFailure(true);
  await assert.rejects(h.service.prepareEditorCopy(game()), /before any copy request/);
  assert.equal(h.copies, 0); assert.deepEqual((await h.service.status()).records, []);
  h.setCheckFailure(false); h.failSave();
  await assert.rejects(h.service.prepareEditorCopy(game()), /no copy was requested/);
  assert.equal(h.copies, 0); assert.deepEqual((await h.service.status()).records, []);
});

test("legacy saved links and unfinished reservations remain readable without resurrecting edit transactions", async () => {
  const seed = harness(); await seed.service.prepareEditorCopy(game()); await seed.settled();
  // Use the same facts fingerprint as production would have saved previously.
  const text = buildCanvaGameText(game());
  const { createHash } = await import("node:crypto");
  const input = game();
  const fingerprint = createHash("sha256").update(JSON.stringify({ text, home: input.homeTeam, away: input.awayTeam, startsAt: input.startsAt, overtime: input.overtimePeriods })).digest("hex");
  for (const status of ["saved", "discarded", "preview", "preparing"] as const) {
    const h = harness([{ draftId: "espn-401910107", fingerprint, status, message: "Legacy copy", editUrl: "https://www.canva.com/d/legacy" }]);
    const record = await h.service.prepareEditorCopy(game());
    assert.equal(record.editUrl, "https://www.canva.com/d/legacy");
    assert.equal(record.status, ["preview", "preparing"].includes(status) ? "needs_review" : status);
    assert.equal(h.copies, 0);
  }
});

test("regulation and all verified overtime counts use the same FINAL source without changing overtime facts", async () => {
  for (const overtimePeriods of [0, 1, 2, 3]) {
    const h = harness(); const input = { ...game(), overtimePeriods };
    await h.service.prepareEditorCopy(input); await h.settled();
    assert.deepEqual(h.usedTemplates, [CANVA_EDITOR_TEMPLATE_ID]);
    assert.equal(input.overtimePeriods, overtimePeriods);
    assert.equal(buildCanvaGameText(input).status, "FINAL");
  }
});

test("MCP adapter only requires copy-design and validates independent copy identity and trusted links", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let result: unknown = { design: { id: "separate-copy", urls: { edit_url: "https://www.canva.com/design/separate-copy/edit" } } };
  const api = createCanvaApi({
    tools: async () => [{ name: "copy_design", inputSchema: { type: "object", properties: { user_intent: { type: "string" } } } }],
    call: async (name, args) => { calls.push({ name, args }); return { content: [{ type: "text", text: JSON.stringify(result) }] }; },
  });
  assert.equal((await api.diagnose()).ready, true); assert.equal(calls.length, 0);
  assert.deepEqual(Object.keys(api).sort(), ["copy", "diagnose"]);
  assert.equal((await api.copy("master")).id, "separate-copy");
  assert.equal(calls[0]!.name, "copy_design"); assert.equal(calls[0]!.args.design_id, "master");
  result = { design: { id: "master", urls: { edit_url: "https://www.canva.com/d/master" } } };
  await assert.rejects(api.copy("master"));
  result = { design: { id: "separate", urls: { edit_url: "https://attacker.example" } } };
  await assert.rejects(api.copy("master"));
  result = { isError: true }; await assert.rejects(api.copy("master"));
});
test("Canva record journal survives restart and rejects malformed/duplicate records without overwriting", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-canva-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "copies.json");
  const store = createCanvaRecordStore(file);
  assert.deepEqual(await store.load(), []);
  const record: CanvaRecord = { draftId: "espn-123", fingerprint: "a".repeat(64), status: "saved", message: "Saved", editUrl: "https://www.canva.com/d/example" };
  await store.save([record]);
  assert.deepEqual(await createCanvaRecordStore(file).load(), [record]);
  await writeFile(file, JSON.stringify({ version: 1, records: [record, record] }));
  await assert.rejects(store.load(), /invalid/);
});

