import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import type { CodingSessionHandoff } from "../workflows/handoffTypes.js";
import type { CodingSessionRequest } from "../workflows/runTypes.js";
import { prepareCodingSession } from "../workflows/codingSession.js";

function harness(active = false, remoteOrigin?: string, ipc: {
  enabled?: boolean; sendError?: Error; deferListen?: boolean;
  loadHandoff?: () => Promise<CodingSessionHandoff | null>;
  prepare?: (signal: AbortSignal) => unknown;
  celticsActive?: boolean;
} = {}) {
  const signals = new Map<string, () => void>();
  const events = new Map<string, () => void>();
  const timers = new Map<number, () => void>();
  const logs: string[] = [];
  const errors: string[] = [];
  const cancelled: string[] = [];
  const celticsCancelled: string[] = [];
  let celticsExecutions = 0;
  const notifications: unknown[] = [];
  let onListening!: () => void;
  const calls = { close: 0, forceClose: 0, execute: 0, environmentLoads: 0, watcherStops: 0 };
  const preparations: { request: CodingSessionRequest | undefined; handoff: CodingSessionHandoff | null | undefined }[] = [];
  const processMock = { argv: ["node", "synthetic-main.ts", ...(remoteOrigin === undefined ? [] : [remoteOrigin])],
    env: { INSTAGRAM_ACCESS_TOKEN: "synthetic-test-token" },
    connected: ipc.enabled === true,
    send: ipc.enabled ? (message: unknown, callback: (error: Error | null) => void) => {
      notifications.push(structuredClone(message)); callback(ipc.sendError ?? null);
    } : undefined,
    exitCode: 0, on: (event: string, callback: () => void) => signals.set(event, callback) };
  let onClosed!: () => void;
  let execute!: (signal: AbortSignal, request?: CodingSessionRequest) => unknown;
  let isShuttingDown!: () => boolean;
  const config = {};
  const dependencies = {};
  const handoffStore = { load: ipc.loadHandoff ?? (async () => null), save: async () => { throw new Error("Unexpected save"); } };
  const celticsService = {
    run: async () => { celticsExecutions++; throw new Error("Unexpected Celtics execution"); },
    getById: async () => { throw new Error("Unexpected draft lookup during startup"); },
  };
  let reviewConstructions = 0;
  const reviewService = { importForReview: () => { throw new Error("Unexpected review import at startup"); } };
  const renderService = { renderForReview: () => { throw new Error("Unexpected rendering at startup"); } };
  const unexpectedPhotoWork = () => { throw new Error("Unexpected photo work at startup"); };
  const photoSource = { fetchPhotos: unexpectedPhotoWork, fetchPhotosInWindow: unexpectedPhotoWork };
  const gameday = { syntheticGameday: true };
  const photoLookup = { findForDraft: unexpectedPhotoWork };
  const photoCache = { add: unexpectedPhotoWork, get: unexpectedPhotoWork, list: unexpectedPhotoWork };
  const photoPreviews = { prepareForDraft: unexpectedPhotoWork };
  const watcher = {
    start: () => { throw new Error("Watcher must not start automatically"); },
    stop: () => { calls.watcherStops++; },
  };
  const celticsManager = {
    getCurrentRun: () => ipc.celticsActive ? { id: "synthetic-celtics-run", status: "running" } : undefined,
    cancelRun: (id: string) => { celticsCancelled.push(id); return true; },
  };
  const server = {
    on: (event: string, callback: () => void) => events.set(event, callback),
    listen(port: number, hostname: string, callback: () => void) {
      assert.equal(port, 3210);
      assert.equal(hostname, "127.0.0.1");
      assert.ok(events.has("error"));
      onListening = callback;
      if (!ipc.deferListen) callback();
    },
    close(callback: () => void) { calls.close++; onClosed = callback; },
    closeAllConnections() { calls.forceClose++; },
  };
  const manager = {
    getCurrentRun: () => active ? { id: "synthetic-run", status: "running" } : undefined,
    cancelRun: (id: string) => { cancelled.push(id); return true; },
  };
  const imports: Record<string, unknown> = {
    "../instagram/publishing/runtime.js": { configuredPublishing: () => ({stop:()=>{}}) },
    "../celtics/gameday/index.js": { createGamedayServices(fetchPhotos: unknown) { assert.equal(fetchPhotos, photoSource.fetchPhotosInWindow); return gameday; } },
    "../celtics/watcher.js": { createCelticsWatcher(deps: { check: unknown; now: unknown; intervalMs: number }) {
      assert.equal(deps.check, celticsService.run);
      assert.equal(typeof deps.now, "function");
      assert.equal(deps.intervalMs, 60_000);
      return watcher;
    } },
    "../instagram/photoSource.js": { createInstagramPhotoSource(token: string) {
      assert.equal(calls.environmentLoads, 1);
      assert.equal(token, "synthetic-test-token");
      return photoSource;
    } },
    "../celtics/photoService.js": { createCelticsPhotoService(deps: { getDraft: unknown; fetchPhotos: unknown }) {
      assert.equal(deps.getDraft, celticsService.getById);
      assert.equal(deps.fetchPhotos, photoSource.fetchPhotos);
      return photoLookup;
    } },
    "../celtics/photoPreviewCache.js": { createCelticsPhotoPreviewCache: () => photoCache },
    "../instagram/photoDownload.js": { downloadInstagramPhoto: unexpectedPhotoWork },
    "../celtics/photoDecode.js": { decodeCelticsPhoto: unexpectedPhotoWork },
    "../celtics/photoPreviewService.js": { createCelticsPhotoPreviewService(deps: { lookup: unknown; cache: unknown; download: unknown; decode: unknown }) {
      assert.equal(deps.lookup, photoLookup);
      assert.equal(deps.cache, photoCache);
      assert.equal(deps.download, unexpectedPhotoWork);
      assert.equal(deps.decode, unexpectedPhotoWork);
      return photoPreviews;
    } },
    "./environment.js": { loadWorkflowEnvironment: () => { calls.environmentLoads++; } },
    "../canva/service.js": { createConfiguredCanvaService: () => {
      assert.equal(calls.environmentLoads, 1, "Load runtime configuration before constructing Canva services");
      return { close: async () => {} };
    } },
    "../canva/routes.js": { handleCanvaRequest: async () => false },
    "./runManager.js": { createWorkflowRunManager(callback: typeof execute) { execute = callback; return manager; } },
    "./server.js": { createWorkflowServer(value: unknown, origin: string, closing: () => boolean, configuredRemote?: string, store?: unknown,
      celtics?: { manager: unknown; service: unknown; reviews?: unknown; renderer?: unknown; watcher?: unknown;
        photos?: { lookup: unknown; previews: unknown; cache: unknown } }, _handler?: unknown, gamedayServices?: unknown) {
      assert.equal(gamedayServices, gameday);
      assert.equal(store, handoffStore);
      assert.equal(celtics?.manager, celticsManager);
      assert.equal(celtics?.service, celticsService);
      assert.equal(celtics?.reviews, reviewService);
      assert.equal(celtics?.renderer, renderService);
      assert.equal(celtics?.watcher, watcher);
      assert.equal(celtics?.photos?.lookup, photoLookup);
      assert.equal(celtics?.photos?.previews, photoPreviews);
      assert.equal(celtics?.photos?.cache, photoCache);
      assert.equal(reviewConstructions, 1);
      assert.equal(configuredRemote, remoteOrigin);
      isShuttingDown = closing;
      assert.equal(value, manager); assert.equal(origin, "http://127.0.0.1:3210"); return server;
    } },
    "../workflows/config.js": { codingSessionHandoffPath: "/synthetic/handoff.json" },
    "../celtics/config.js": {
      celticsDraftFilePath: "/synthetic/celtics-drafts.json",
      celticsPostReviewFilePath: "/synthetic/celtics-post-reviews.json",
      celticsPostImageDirectory: "/synthetic/celtics-post-images",
    },
    "../celtics/reviewService.js": { createCelticsPostReviewService(path: string, directory: string, lookup: unknown) {
      assert.equal(path, "/synthetic/celtics-post-reviews.json");
      assert.equal(directory, "/synthetic/celtics-post-images");
      assert.equal(lookup, celticsService.getById);
      reviewConstructions++;
      return reviewService;
    } },
    "../celtics/renderReviewService.js": { createCelticsRenderReviewService(dependencies: { getDraft: unknown; importForReview: unknown }) {
      assert.equal(dependencies.getDraft, celticsService.getById);
      assert.equal(dependencies.importForReview, reviewService.importForReview);
      return renderService;
    } },
    "../celtics/service.js": { createCelticsDraftService(path: string) {
      assert.equal(path, "/synthetic/celtics-drafts.json"); return celticsService;
    } },
    "../celtics/runManager.js": { createCelticsDraftRunManager(execute: unknown) {
      assert.equal(execute, celticsService.run); return celticsManager;
    } },
    "../workflows/handoffStore.js": { createCodingSessionHandoffStore(path: string) {
      assert.equal(path, "/synthetic/handoff.json"); return handoffStore;
    } },
    "../workflows/index.js": {
      codingSessionConfig: config, macCodingSessionDependencies: dependencies,
      prepareCodingSession(value: unknown, ops: unknown, signal: AbortSignal, request?: CodingSessionRequest, handoff?: CodingSessionHandoff | null) {
        assert.equal(value, config); assert.equal(ops, dependencies);
        preparations.push({ request, handoff });
        calls.execute++;
        if (ipc.prepare) return ipc.prepare(signal);
        assert.equal(signal.aborted, false);
        return Promise.resolve({ status: "completed", steps: [] });
      },
    },
  };
  runInNewContext(transformSync(readFileSync(new URL("../web/main.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    require(name: string) { assert.ok(name in imports); return imports[name]; },
    process: processMock,
    console: { log: (message: string) => logs.push(message), error: (message: string) => errors.push(message) },
    setTimeout(callback: () => void, delay: number) { assert.equal(delay, 2000); timers.set(1, callback); return 1; },
    clearTimeout: (id: number) => timers.delete(id),
  });
  return { signals, events, timers, logs, errors, cancelled, calls, processMock, notifications,
    listenReady: () => onListening(),
    closeComplete: () => onClosed(), execute: (signal: AbortSignal, request?: CodingSessionRequest) => execute(signal, request),
    preparations, celticsCancelled, celticsExecutions: () => celticsExecutions,
    isShuttingDown: () => isShuttingDown() };
}

test("web startup wires Celtics dependencies without executing a draft request", () => {
  const h = harness();
  assert.equal(h.calls.environmentLoads, 1);
  assert.equal(h.celticsExecutions(), 0);
  assert.equal(h.calls.watcherStops, 0);
  assert.deepEqual(h.celticsCancelled, []);
});

test("shutdown cancels the Celtics manager's own run independently of coding-session work", () => {
  for (const codingActive of [false, true]) {
    const h = harness(codingActive, undefined, { celticsActive: true });
    h.signals.get("SIGTERM")!();
    h.signals.get("SIGINT")!();
    assert.equal(h.calls.watcherStops, 1);
    assert.deepEqual(h.celticsCancelled, ["synthetic-celtics-run"]);
    assert.deepEqual(h.cancelled, codingActive ? ["synthetic-run"] : []);
    assert.equal(h.celticsExecutions(), 0);
  }
});

test("each Prepare loads the latest handoff and forwards its session request", async () => {
  let note: CodingSessionHandoff | null = null;
  let loads = 0;
  const h = harness(false, undefined, { loadHandoff: async () => { loads++; return note; } });
  assert.equal(loads, 0);
  await h.execute(new AbortController().signal);
  assert.equal(h.preparations[0]!.handoff, null);
  note = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  const request = { goal: "Practice React" };
  await h.execute(new AbortController().signal, request);
  assert.equal(loads, 2);
  assert.equal(h.preparations[1]!.handoff, note);
  assert.equal(h.preparations[1]!.request, request);
});

test("handoff load failures prevent preparation instead of becoming an empty note", async () => {
  const error = new Error("Synthetic storage failure");
  const h = harness(false, undefined, { loadHandoff: async () => { throw error; } });
  await assert.rejects(Promise.resolve(h.execute(new AbortController().signal)), value => value === error);
  assert.equal(h.calls.execute, 0);
});

test("cancellation during handoff loading reaches preparation before any workspace action", async () => {
  let finish!: (note: CodingSessionHandoff | null) => void;
  let actions = 0;
  const controller = new AbortController();
  const h = harness(false, undefined, {
    loadHandoff: () => new Promise(resolve => { finish = resolve; }),
    prepare: signal => prepareCodingSession({ workspacePath: "/synthetic/project" }, {
      openWorkspace: async () => { actions++; },
      readCheckpoint: async () => { actions++; return ""; },
      readGitStatus: async () => { actions++; return ""; },
    }, signal),
  });
  const pending = h.execute(controller.signal);
  controller.abort();
  finish(null);
  const result = await pending as { status: string };
  assert.equal(result.status, "cancelled");
  assert.equal(actions, 0);
});

test("web entry point binds loopback without executing its workflow at startup", async () => {
  const h = harness();
  assert.equal(h.calls.execute, 0);
  assert.equal(h.isShuttingDown(), false);
  assert.match(h.logs[0]!, /listening at http:\/\/127\.0\.0\.1:3210/);
  await h.execute(new AbortController().signal);
  assert.equal(h.calls.execute, 1);
});

test("web entry point forwards an optional remote origin while still binding loopback", () => {
  const h = harness(false, "https://jarvis.example.ts.net");
  assert.equal(h.calls.execute, 0);
  assert.equal(h.isShuttingDown(), false);
});

test("both shutdown signals cancel active work once and clear the connection timer", () => {
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const h = harness(true);
    h.signals.get(signal)!();
    assert.equal(h.isShuttingDown(), true);
    h.signals.get("SIGINT")!();
    assert.deepEqual(h.cancelled, ["synthetic-run"]);
    assert.equal(h.calls.close, 1);
    assert.equal(h.timers.size, 1);
    h.closeComplete();
    assert.equal(h.timers.size, 0);
    assert.equal(h.calls.forceClose, 0);
    assert.match(h.logs.at(-1)!, /stopped accepting connections/);
  }
});

test("shutdown closes lingering connections after the two-second grace period", () => {
  const h = harness();
  h.signals.get("SIGINT")!();
  assert.deepEqual(h.cancelled, []);
  h.timers.get(1)!();
  assert.equal(h.calls.forceClose, 1);
  h.closeComplete();
  assert.equal(h.timers.size, 0);
});

test("server errors report a safe diagnostic and unsuccessful exit code", () => {
  const h = harness();
  h.events.get("error")!();
  assert.equal(h.processMock.exitCode, 1);
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0]!, /port 3210/);
  assert.equal(h.calls.execute, 0);
});

test("workflow child sends readiness only after its own server has started listening", () => {
  const h = harness(false, undefined, { enabled: true, deferListen: true });
  assert.deepEqual(h.notifications, []);
  h.listenReady();
  assert.deepEqual(h.notifications, [{ type: "workflow-ready" }]);
  assert.equal(h.isShuttingDown(), false);
});

test("workflow readiness notification failure triggers service cleanup", () => {
  const h = harness(true, undefined, { enabled: true, sendError: new Error("Synthetic closed channel") });
  assert.equal(h.processMock.exitCode, 1);
  assert.equal(h.isShuttingDown(), true);
  assert.deepEqual(h.cancelled, ["synthetic-run"]);
  assert.ok(h.errors.some(message => message.includes("Could not notify the launcher")));
  h.closeComplete();
  assert.equal(h.timers.size, 0);
});
