import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseCelticsDraftRun } from "../celtics/runSnapshot.js";

const id = "12345678-1234-4234-8234-123456789abc";
const running = { id, status: "running" };
const finished = { id, status: "completed", outcome: { status: "not_found" } };
const reply = (run: unknown, status = 200) => ({
  status, ok: status >= 200 && status < 300,
  json: async () => ({ run }), body: { cancel: async () => {} },
});
type Call = { url: string; options: RequestInit };
function harness(
  respond: (call: Call, index: number) => Promise<ReturnType<typeof reply>> | ReturnType<typeof reply>,
  pause: (signal?: AbortSignal) => void = () => {},
) {
  const calls: Call[] = [];
  let clock = 0;
  const moduleObject = { exports: {} };
  const source = readFileSync(new URL("../celtics/client.ts", import.meta.url), "utf8");
  runInNewContext(transformSync(source, { loader: "ts", format: "cjs", target: "es2022" }).code, {
    module: moduleObject, exports: moduleObject.exports,
    Date: { now: () => clock }, AbortSignal,
    require(name: string) {
      if (name === "node:crypto") return { randomUUID: () => id };
      if (name === "./runSnapshot.js") return { parseCelticsDraftRun };
      assert.equal(name, "node:timers/promises");
      return { setTimeout: async (ms: number, value: unknown, options: { signal?: AbortSignal }) => {
        assert.equal(ms, 500); assert.equal(value, undefined);
        clock += ms; pause(options.signal); options.signal?.throwIfAborted();
      } };
    },
    fetch: async (url: string, options: RequestInit) => {
      assert.ok(url.startsWith("http://127.0.0.1:3210/api/celtics/run"));
      assert.equal(options.redirect, "error");
      calls.push({ url, options }); return respond(calls.at(-1)!, calls.length - 1);
    },
  });
  const client = moduleObject.exports as typeof import("../celtics/client.js");
  return { ...client, calls };
}

test("Celtics voice client polls its own ID until terminal and submits once", async () => {
  const h = harness((_call, index) => reply(index < 2 ? running : finished, index === 0 ? 202 : 200));
  const outcome = await h.requestCelticsDraft();
  assert.equal(outcome.status, "finished");
  if (outcome.status === "finished") assert.equal(outcome.run.status, "completed");
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[0]!.options.method, "POST");
  assert.equal((h.calls[0]!.options.headers as Record<string, string>)["x-jarvis-run-id"], id);
  assert.ok(h.calls.slice(1).every(call => call.url.endsWith(`/${id}`)));
});

test("Celtics voice client recovers a lost POST response without resubmitting", async () => {
  const h = harness((_call, index) => { if (index === 0) throw new Error("Lost acknowledgement"); return reply(finished); });
  assert.equal((await h.requestCelticsDraft()).status, "finished");
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls.filter(call => call.options.method === "POST").length, 1);
});

test("Celtics voice client handles busy, unavailable, and mismatched run responses", async () => {
  for (const [response, expected] of [[reply(null, 409), "busy"], [reply(null, 503), "unavailable"], [reply({ ...running, id: "87654321-4321-4321-8321-cba987654321" }, 202), "unavailable"]] as const) {
    const h = harness(() => response);
    assert.equal((await h.requestCelticsDraft()).status, expected);
    assert.equal(h.calls.length, 1);
  }
});

test("Celtics voice client cancels only its own run when interrupted during polling", async () => {
  const controller = new AbortController();
  const h = harness(call => reply(running, call.url.endsWith("/cancel") ? 202 : 202), () => controller.abort());
  assert.equal((await h.requestCelticsDraft(controller.signal)).status, "cancelled");
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls[1]!.url.endsWith(`/${id}/cancel`));
  assert.equal(h.calls[1]!.options.signal?.aborted, false);
  const beforeStart = harness(() => { throw new Error("Must not fetch"); });
  assert.equal((await beforeStart.requestCelticsDraft(controller.signal)).status, "cancelled");
  assert.equal(beforeStart.calls.length, 0);
});

test("Celtics voice client bounds polling and requests cancellation on deadline", async () => {
  const h = harness(() => reply(running, 202));
  assert.equal((await h.requestCelticsDraft()).status, "unavailable");
  assert.ok(h.calls.at(-1)!.url.endsWith(`/${id}/cancel`));
  assert.equal(h.calls.filter(call => call.options.method === "POST" && !call.url.endsWith("/cancel")).length, 1);
});
