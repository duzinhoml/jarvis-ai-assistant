import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

function harness(active = false, remoteOrigin?: string) {
  const signals = new Map<string, () => void>();
  const events = new Map<string, () => void>();
  const timers = new Map<number, () => void>();
  const logs: string[] = [];
  const errors: string[] = [];
  const cancelled: string[] = [];
  const calls = { close: 0, forceClose: 0, execute: 0 };
  const processMock = { argv: ["node", "synthetic-main.ts", ...(remoteOrigin === undefined ? [] : [remoteOrigin])],
    exitCode: 0, on: (event: string, callback: () => void) => signals.set(event, callback) };
  let onClosed!: () => void;
  let execute!: (signal: AbortSignal) => unknown;
  let isShuttingDown!: () => boolean;
  const config = {};
  const dependencies = {};
  const server = {
    on: (event: string, callback: () => void) => events.set(event, callback),
    listen(port: number, hostname: string, callback: () => void) {
      assert.equal(port, 3210);
      assert.equal(hostname, "127.0.0.1");
      assert.ok(events.has("error"));
      callback();
    },
    close(callback: () => void) { calls.close++; onClosed = callback; },
    closeAllConnections() { calls.forceClose++; },
  };
  const manager = {
    getCurrentRun: () => active ? { id: "synthetic-run", status: "running" } : undefined,
    cancelRun: (id: string) => { cancelled.push(id); return true; },
  };
  const imports: Record<string, unknown> = {
    "./runManager.js": { createWorkflowRunManager(callback: typeof execute) { execute = callback; return manager; } },
    "./server.js": { createWorkflowServer(value: unknown, origin: string, closing: () => boolean, configuredRemote?: string) {
      assert.equal(configuredRemote, remoteOrigin);
      isShuttingDown = closing;
      assert.equal(value, manager); assert.equal(origin, "http://127.0.0.1:3210"); return server;
    } },
    "../workflows/index.js": {
      codingSessionConfig: config, macCodingSessionDependencies: dependencies,
      prepareCodingSession(value: unknown, ops: unknown, signal: AbortSignal) {
        assert.equal(value, config); assert.equal(ops, dependencies);
        assert.equal(signal.aborted, false); calls.execute++;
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
  return { signals, events, timers, logs, errors, cancelled, calls, processMock,
    closeComplete: () => onClosed(), execute: (signal: AbortSignal) => execute(signal),
    isShuttingDown: () => isShuttingDown() };
}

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
