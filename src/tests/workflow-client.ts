import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseWorkflowRun } from "../workflows/runSnapshot.js";

const origin = "http://127.0.0.1:3210";
const id = "12345678-1234-4234-8234-123456789abc";
const otherId = "87654321-4321-4321-8321-cba987654321";
const serviceId = "aaaaaaaa-1234-4234-8234-123456789abc";
const running = { id, status: "running" };
const finished = { id, status: "completed", result: {
  status: "completed", steps: [{ step: "prepare_briefing", status: "completed", message: "Prepared." }],
  briefing: "Synthetic completed briefing.",
} };
type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): Reply => ({
  ok: status >= 200 && status < 300, status, json: async () =>
    body && typeof body === "object" && "run" in body
      ? { admission: { serviceId, sequence: 0 }, ...body } : body,
});
type Timeout = { milliseconds: number; controller: AbortController };
type Call = { url: string; options: RequestInit };

function harness(
  respond: (call: Call, index: number, timeouts: Timeout[]) => Reply | Promise<Reply>,
  pause: (signal: AbortSignal) => void | Promise<void> = () => {},
) {
  const requests: Call[] = [];
  const timeouts: Timeout[] = [];
  const delays: AbortSignal[] = [];
  const moduleObject = { exports: {} };
  const source = readFileSync(new URL("../workflows/client.ts", import.meta.url), "utf8");
  runInNewContext(transformSync(source, { loader: "ts", format: "cjs", target: "es2022" }).code, {
    module: moduleObject, exports: moduleObject.exports,
    require(name: string) {
      if (name === "node:crypto") return { randomUUID: () => id };
      if (name === "./runSnapshot.js") return { parseWorkflowRun };
      assert.equal(name, "node:timers/promises");
      return { setTimeout: async (milliseconds: number, value: unknown, options: { signal: AbortSignal }) => {
        assert.equal(milliseconds, 250); assert.equal(value, undefined);
        delays.push(options.signal); await pause(options.signal); options.signal.throwIfAborted();
      } };
    },
    AbortSignal: {
      any: (signals: AbortSignal[]) => AbortSignal.any(signals),
      timeout(milliseconds: number) {
        const controller = new AbortController(); timeouts.push({ milliseconds, controller });
        return controller.signal;
      },
    },
    fetch: async (url: string, options: RequestInit) => {
      assert.ok(url.startsWith(`${origin}/api/run`));
      assert.equal(options.redirect, "error");
      assert.ok(options.signal);
      const call = { url, options }; requests.push(call);
      return respond(call, requests.length - 1, timeouts);
    },
  });
  const { requestCodingSession } = moduleObject.exports as {
    requestCodingSession: typeof import("../workflows/client.js").requestCodingSession;
  };
  return { requestCodingSession, requests, timeouts, delays };
}

test("workflow client does no work for a pre-aborted caller", async () => {
  const h = harness(() => { throw new Error("Must not fetch"); });
  const controller = new AbortController(); controller.abort();
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.requests.length, 0);
});

test("availability failures and invalid snapshots never dispatch a workflow", async () => {
  for (const response of [reply(null), reply({}), reply({ run: {} }), reply({}, 503)]) {
    const h = harness(() => response);
    assert.equal((await h.requestCodingSession()).status, "unavailable");
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0]!.options.method, undefined);
    assert.equal(h.timeouts[0]!.milliseconds, 5000);
  }
  const h = harness(() => { throw new Error("Synthetic refused connection"); });
  assert.equal((await h.requestCodingSession()).status, "unavailable");
});

test("preflight cancellation during body reading takes priority over a busy snapshot", async () => {
  const controller = new AbortController();
  const h = harness(() => ({ ok: true, status: 200, json: async () => {
    controller.abort(); return { run: running };
  } }));
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.requests.length, 1);
});

test("busy preflight and start conflict never cancel another interface's run", async () => {
  for (const preflightBusy of [false, true]) {
    const h = harness((_call, index) => index === 0
      ? reply({ run: preflightBusy ? running : null }) : reply({}, 409));
    assert.equal((await h.requestCodingSession()).status, "busy");
    assert.equal(h.requests.length, preflightBusy ? 1 : 2);
    assert.ok(h.requests.every(call => !call.url.endsWith("/cancel")));
  }
});

test("workflow client starts once with local headers and polls only its accepted ID", async () => {
  const h = harness((call, index) => {
    if (index === 0) return reply({ run: { ...finished, id: otherId } });
    if (index === 1) {
      assert.equal(call.options.method, "POST");
      const headers = call.options.headers as Record<string, string>;
      assert.equal(headers.Origin, origin);
      assert.equal(headers["x-jarvis-request"], "workflow");
      return reply({ run: running }, 202);
    }
    assert.equal(call.url, `${origin}/api/run/${id}`);
    return reply({ run: index === 2 ? running : finished });
  });
  const outcome = await h.requestCodingSession();
  assert.equal(outcome.status, "finished");
  if (outcome.status === "finished") assert.deepEqual(outcome.run, finished);
  assert.equal(h.requests.length, 4);
  assert.equal(h.delays.length, 1);
  assert.equal(h.timeouts.filter(item => item.milliseconds === 30000).length, 1);
});

test("an immediately finished start response needs no polling", async () => {
  const h = harness((_call, index) => reply({ run: index === 0 ? null : finished }));
  assert.equal((await h.requestCodingSession()).status, "finished");
  assert.equal(h.requests.length, 2);
  assert.equal(h.delays.length, 0);
});

test("lost or malformed start acknowledgments are unconfirmed and never replayed", async () => {
  for (const body of [null, {}, { run: null }, { run: {} }]) {
    const h = harness((_call, index) => reply(index === 0 ? { run: null } : body));
    assert.equal((await h.requestCodingSession()).status, "unconfirmed");
    assert.equal(h.requests.length, 4);
    assert.equal(h.requests.filter(call => call.options.method === "POST" && call.url === `${origin}/api/run`).length, 1);
  }
  const h = harness((_call, index) => {
    if (index === 0) return reply({ run: null });
    throw new Error("Synthetic lost start acknowledgment");
  });
  assert.equal((await h.requestCodingSession()).status, "unconfirmed");
  assert.equal(h.requests.length, 4);
});

test("interruption before start acknowledgment still cancels exactly the accepted run", async () => {
  const controller = new AbortController();
  const h = harness((call, index) => {
    if (index === 0) return reply({ run: null });
    if (index === 1) {
      controller.abort();
      assert.equal(call.options.signal!.aborted, false, "Admission response has an independent timeout");
      return reply({ run: running }, 202);
    }
    assert.equal(call.url, `${origin}/api/run/${id}/cancel`);
    assert.equal(call.options.method, "POST");
    assert.equal(call.options.signal!.aborted, false, "Cleanup must not reuse an aborted signal");
    return reply({}, 202);
  });
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.requests.length, 3);
});

test("interruption during polling delay cancels owned work, with uncertain cleanup reported honestly", async () => {
  for (const cleanupStatus of [202, 409, 503]) {
    const controller = new AbortController();
    const h = harness((call, index) => {
      if (index === 0) return reply({ run: null });
      if (call.url.endsWith("/cancel")) return reply({}, cleanupStatus);
      return reply({ run: running });
    }, () => { controller.abort(); });
    assert.equal((await h.requestCodingSession(controller.signal)).status,
      cleanupStatus === 202 ? "cancelled" : "unconfirmed");
    assert.equal(h.requests.at(-1)!.url, `${origin}/api/run/${id}/cancel`);
    assert.equal(h.requests.filter(call => call.url.endsWith("/cancel")).length, 1);
  }
});

test("monitor deadline requests owned cancellation but does not claim a confirmed result", async () => {
  const h = harness((call, index, timeouts) => {
    if (index === 0) return reply({ run: null });
    if (index === 1) return reply({ run: running });
    if (call.url.endsWith("/cancel")) return reply({}, 202);
    timeouts.find(item => item.milliseconds === 30000)!.controller.abort();
    return reply({ run: running });
  });
  assert.equal((await h.requestCodingSession()).status, "unconfirmed");
  assert.equal(h.requests.at(-1)!.url, `${origin}/api/run/${id}/cancel`);
});

test("missing, mismatched, or malformed poll results never switch ownership or replay work", async () => {
  for (const response of [reply({}, 404), reply({ run: { ...finished, id: otherId } }),
    reply({ run: null }), reply({ run: {} })]) {
    const h = harness((_call, index) => index === 0 ? reply({ run: null })
      : index === 1 ? reply({ run: running }) : response);
    assert.equal((await h.requestCodingSession()).status, "unconfirmed");
    assert.equal(h.requests.length, 3);
  }
  const h = harness((_call, index) => {
    if (index === 0) return reply({ run: null });
    if (index === 1) return reply({ run: running });
    throw new Error("Synthetic lost polling response");
  });
  assert.equal((await h.requestCodingSession()).status, "unconfirmed");
  assert.equal(h.requests.length, 3);
});

test("a lost start acknowledgment is recovered by the client-generated ID with no action replay", async () => {
  const h = harness((call, index) => {
    if (index === 0) return reply({ run: null });
    if (index === 1) {
      const headers = call.options.headers as Record<string, string>;
      assert.equal(headers["x-jarvis-run-id"], id);
      assert.equal(headers["x-jarvis-service-id"], serviceId);
      assert.equal(headers["x-jarvis-sequence"], "0");
      throw new Error("Synthetic lost acknowledgment after acceptance");
    }
    assert.equal(call.url, `${origin}/api/run/${id}`);
    assert.equal((call.options.headers as Record<string, string>)["x-jarvis-service-id"], serviceId);
    return reply({ run: finished });
  });
  const outcome = await h.requestCodingSession();
  assert.equal(outcome.status, "finished");
  assert.equal(h.requests.length, 3);
  assert.equal(h.requests.filter(call => call.options.method === "POST").length, 1);
});

test("an aborted caller can cancel a known ID even when the start acknowledgment is lost", async () => {
  const controller = new AbortController();
  const h = harness((call, index) => {
    if (index === 0) return reply({ run: null });
    if (index === 1) { controller.abort(); throw new Error("Synthetic lost acknowledgment"); }
    assert.equal(call.url, `${origin}/api/run/${id}/cancel`);
    assert.equal((call.options.headers as Record<string, string>)["x-jarvis-run-id"], id);
    return reply({}, 202);
  });
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.requests.length, 3);
});

test("missing or invalid admission metadata fails before sending an action", async () => {
  for (const admission of [undefined, null, {}, { serviceId, sequence: -1 },
    { serviceId, sequence: 0.5 }, { serviceId: "invalid", sequence: 0 }]) {
    const h = harness(() => reply({ run: null, admission }));
    assert.equal((await h.requestCodingSession()).status, "unavailable");
    assert.equal(h.requests.length, 1);
  }
});

test("interruption during an unsuccessful poll response still sends owned cancellation", async () => {
  const controller = new AbortController();
  const h = harness((call, index) => {
    if (index === 0) return reply({ run: null });
    if (index === 1) return reply({ run: running });
    if (call.url.endsWith("/cancel")) return reply({}, 202);
    controller.abort();
    return reply({}, 503);
  });
  assert.equal((await h.requestCodingSession(controller.signal)).status, "cancelled");
  assert.equal(h.requests.at(-1)!.url, `${origin}/api/run/${id}/cancel`);
});
