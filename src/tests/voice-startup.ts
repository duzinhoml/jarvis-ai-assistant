import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

function harness(connected = false, sendError?: Error) {
  let initialize!: () => void;
  let fail!: (error: Error) => void;
  const initialization = new Promise<void>((resolve, reject) => { initialize = resolve; fail = reject; });
  const notifications: unknown[] = [];
  const signals: { pid: number; signal: string }[] = [];
  const errors: unknown[][] = [];
  let cleanupCalls = 0;
  const processMock = {
    connected, pid: 60001, exitCode: undefined as number | undefined,
    send(message: unknown, callback: (error: Error | null) => void) {
      notifications.push(structuredClone(message)); callback(sendError ?? null);
    },
    kill(pid: number, signal: string) { signals.push({ pid, signal }); },
  };
  const imports: Record<string, unknown> = {
    "./voice/controller.js": { startVoiceController: () => initialization },
    "./tts/kokoro.js": { shutdownKokoroWorker: async () => { cleanupCalls++; } },
    // Substitute configuration loading: tests never access environment files or values.
    "node:process": { loadEnvFile: () => {} },
  };
  runInNewContext(transformSync(readFileSync(new URL("../main.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    process: processMock,
    require(name: string) { assert.ok(name in imports); return imports[name]; },
    console: { log() {}, error: (...args: unknown[]) => errors.push(args) },
  });
  return { initialize, fail, notifications, signals, errors, processMock, cleanupCalls: () => cleanupCalls };
}
async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }

test("voice child notifies the launcher only after controller initialization resolves", async () => {
  const h = harness(true);
  assert.deepEqual(h.notifications, []);
  h.initialize(); await flush();
  assert.deepEqual(h.notifications, [{ type: "voice-initialized" }]);
  assert.deepEqual(h.signals, []);
});

test("standalone voice startup does not attempt IPC notification", async () => {
  const h = harness(); h.initialize(); await flush();
  assert.deepEqual(h.notifications, []);
  assert.deepEqual(h.signals, []);
  assert.equal(h.processMock.exitCode, undefined);
});

test("voice IPC failure requests the existing SIGTERM shutdown path", async () => {
  const h = harness(true, new Error("Synthetic closed IPC channel"));
  h.initialize(); await flush();
  assert.equal(h.processMock.exitCode, 1);
  assert.deepEqual(h.signals, [{ pid: 60001, signal: "SIGTERM" }]);
  assert.ok(h.errors.some(entry => String(entry[0]).includes("Could not notify the launcher")));
});

test("voice initialization failure sends no readiness and attempts worker cleanup", async () => {
  const h = harness(true);
  h.fail(new Error("Synthetic initialization failure")); await flush();
  assert.equal(h.processMock.exitCode, 1);
  assert.equal(h.cleanupCalls(), 1);
  assert.deepEqual(h.notifications, []);
});
