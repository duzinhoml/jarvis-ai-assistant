import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { RequestListener, IncomingHttpHeaders } from "node:http";
import { transformSync } from "esbuild";
import { createWorkflowRunManager } from "../web/runManager.js";
import { renderWorkflowPage } from "../web/page.js";
import type { WorkflowResult } from "../workflows/types.js";

const origin = "http://127.0.0.1:3210";
const host = "127.0.0.1:3210";

function harness(configuredOrigin = origin, isShuttingDown = () => false, remoteOrigin?: string) {
  let finish!: (result: WorkflowResult) => void;
  let signal: AbortSignal | undefined;
  let calls = 0;
  const manager = createWorkflowRunManager(async requestSignal => {
    calls++;
    signal = requestSignal;
    return new Promise<WorkflowResult>(resolve => { finish = resolve; });
  });
  let listener!: RequestListener;
  const moduleObject = { exports: {} };
  const compiled = transformSync(readFileSync(new URL("../web/server.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
    define: { "import.meta.url": JSON.stringify(new URL("../web/server.ts", import.meta.url).href) },
  }).code;
  runInNewContext(compiled, {
    module: moduleObject, exports: moduleObject.exports, URL,
    require(name: string) {
      if (name === "./page.js") return { renderWorkflowPage };
      if (name === "node:fs") return {
        readFileSync(file: URL, encoding: string) {
          assert.equal(file.href, new URL("../web/client.js", import.meta.url).href);
          assert.equal(encoding, "utf8");
          return "/* Synthetic browser script. */";
        },
      };
      assert.equal(name, "node:http");
      return { createServer(callback: RequestListener) { listener = callback; return {}; } };
    },
  });
  const { createWorkflowServer } = moduleObject.exports as {
    createWorkflowServer: typeof import("../web/server.js").createWorkflowServer;
  };
  createWorkflowServer(manager, configuredOrigin, isShuttingDown, remoteOrigin);

  function request(method: string, url: string, headers: IncomingHttpHeaders = { host }) {
    const response = {
      statusCode: 0,
      headers: {} as Record<string, string>,
      body: "",
      ends: 0,
      setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
      end(body: string) { this.ends++; this.body = body; },
    };
    listener({ method, url, headers } as Parameters<RequestListener>[0],
      response as unknown as Parameters<RequestListener>[1]);
    assert.equal(response.ends, 1, "Every request must send exactly one response");
    const isHtml = response.headers["content-type"] === "text/html; charset=utf-8";
    const isScript = response.headers["content-type"] === "text/javascript; charset=utf-8";
    if (!isHtml && !isScript) assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["x-content-type-options"], "nosniff");
    assert.equal(response.headers["access-control-allow-origin"], undefined);
    return { status: response.statusCode, body: isHtml || isScript ? response.body : JSON.parse(response.body),
      ...(response.headers.connection ? { connection: response.headers.connection } : {}) };
  }
  const post = (url: string) => request("POST", url, {
    host, origin, "x-jarvis-request": "workflow",
  });
  return { request, post, manager, calls: () => calls, signal: () => signal,
    finish: (result: WorkflowResult) => finish(result) };
}

test("remote origin configuration requires a canonical HTTPS Tailscale address", () => {
  for (const value of ["http://jarvis.example.ts.net", "https://example.com",
    "https://jarvis.example.ts.net.attacker.example", "https://jarvis.example.ts.net:8443",
    "https://jarvis.example.ts.net/", "https://jarvis.example.ts.net/path",
    "https://jarvis.example.ts.net?query=1", "https://jarvis.example.ts.net#fragment",
    "https://synthetic:synthetic@jarvis.example.ts.net", ""]) {
    assert.throws(() => harness(origin, () => false, value));
  }
  assert.doesNotThrow(() => harness(origin, () => false, "https://jarvis.example.ts.net"));
});

test("remote requests require the exact configured host and its matching origin", () => {
  const remoteOrigin = "https://jarvis.example.ts.net";
  const remoteHost = "jarvis.example.ts.net";
  const h = harness(origin, () => false, remoteOrigin);
  assert.equal(h.request("GET", "/", { host: remoteHost }).status, 200);
  assert.equal(h.request("GET", "/api/run", { host }).status, 200);
  for (const headers of [
    { host: remoteHost, origin },
    { host, origin: remoteOrigin },
    { host: "other.example.ts.net", origin: remoteOrigin },
    { host: remoteHost },
    { host: remoteHost, origin: "null" },
  ]) assert.equal(h.request("POST", "/api/run", {
    ...headers, "x-jarvis-request": "workflow",
  }).status, 403);
  assert.equal(h.request("POST", "/api/run", { host: remoteHost, origin: remoteOrigin }).status, 403);
  assert.equal(h.calls(), 0);
  assert.equal(h.request("POST", "/api/run", {
    host: remoteHost, origin: remoteOrigin, "x-jarvis-request": "workflow",
  }).status, 202);
  assert.equal(h.calls(), 1);
});

test("remote mode stays disabled by default and forwarded headers cannot authorize requests", () => {
  const h = harness();
  assert.equal(h.request("GET", "/", { host: "jarvis.example.ts.net" }).status, 403);
  assert.equal(h.request("POST", "/api/run", {
    host: "untrusted.example", origin, "x-jarvis-request": "workflow",
    "x-forwarded-host": host, "x-forwarded-proto": "http",
  }).status, 403);
  assert.equal(h.calls(), 0);
});

test("remote configuration preserves local actions and rejects forwarded-host substitution", () => {
  const remoteOrigin = "https://jarvis.example.ts.net";
  const h = harness(origin, () => false, remoteOrigin);
  assert.equal(h.request("POST", "/api/run", {
    host, origin: remoteOrigin, "x-forwarded-host": "jarvis.example.ts.net",
    "x-forwarded-proto": "https", "x-jarvis-request": "workflow",
  }).status, 403);
  assert.equal(h.calls(), 0);
  assert.equal(h.post("/api/run").status, 202);
  assert.equal(h.calls(), 1);
});

test("remote cancellation and shutdown retain the same ownership and request protections", async () => {
  let closing = false;
  const remoteOrigin = "https://jarvis.example.ts.net";
  const headers = { host: "jarvis.example.ts.net", origin: remoteOrigin,
    "x-jarvis-request": "workflow" };
  const h = harness(origin, () => closing, remoteOrigin);
  const started = h.request("POST", "/api/run", headers);
  const cancelPath = `/api/run/${started.body.run.id}/cancel`;
  assert.equal(h.request("POST", "/api/run", headers).status, 409);
  assert.equal(h.request("POST", cancelPath, { ...headers, origin }).status, 403);
  assert.equal(h.signal()?.aborted, false);
  assert.equal(h.request("POST", cancelPath, headers).status, 202);
  assert.equal(h.signal()?.aborted, true);
  h.finish({ status: "completed", steps: [], briefing: "Must not appear" });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const final = h.request("GET", "/api/run", headers).body.run;
  assert.equal(final.status, "cancelled");
  assert.equal(final.result.briefing, undefined);
  closing = true;
  assert.equal(h.request("POST", "/api/run", headers).status, 503);
  assert.equal(h.calls(), 1);
});

test("shutdown rejects requests on existing connections without starting another workflow", async () => {
  let closing = false;
  const h = harness(origin, () => closing);
  const started = h.post("/api/run");
  assert.equal(started.status, 202);
  h.finish({ status: "completed", steps: [] });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  closing = true;
  for (const reply of [h.post("/api/run"), h.request("GET", "/api/run"),
    h.post(`/api/run/${started.body.run.id}/cancel`), h.request("GET", "/")]) {
    assert.equal(reply.status, 503);
    assert.equal(reply.connection, "close");
    assert.equal(reply.body.error, "The workflow server is shutting down.");
  }
  assert.equal(h.calls(), 1);
});

test("server configuration requires a canonical HTTP loopback origin with a fixed port", () => {
  for (const value of [
    "https://127.0.0.1:3210", "http://localhost:3210", "http://0.0.0.0:3210",
    "http://192.168.1.10:3210",
  ]) assert.throws(() => harness(value), /requires an HTTP origin on 127\.0\.0\.1/);
  for (const value of [
    `${origin}/`, `${origin}/api/run`, `${origin}?start=true`, `${origin}#fragment`,
    "http://synthetic:synthetic@127.0.0.1:3210",
  ]) assert.throws(() => harness(value), /only the scheme, host, and port/);
  for (const value of ["http://127.0.0.1", "http://127.0.0.1:0"]) {
    assert.throws(() => harness(value), /requires an explicit port/);
  }
  assert.throws(() => harness("http://127.0.0.1:65536"));
  assert.throws(() => harness("not a URL"));
  assert.doesNotThrow(() => harness(origin));
  assert.doesNotThrow(() => harness("http://127.0.0.1:65535"));
});

test("API rejects unexpected hosts and untrusted POST requests before execution", () => {
  const h = harness();
  for (const headers of [{}, { host: "example.com" }, { host: "localhost:3210" }]) {
    assert.equal(h.request("GET", "/api/run", headers).status, 403);
    assert.equal(h.request("POST", "/api/run", headers).status, 403);
  }
  for (const headers of [
    { host },
    { host, origin: "http://example.com", "x-jarvis-request": "workflow" },
    { host, origin },
    { host, origin, "x-jarvis-request": "wrong" },
  ]) {
    assert.equal(h.request("POST", "/api/run", headers).status, 403);
    assert.equal(h.request("POST", "/api/run/00000000-0000-0000-0000-000000000000/cancel", headers).status, 403);
  }
  assert.equal(h.calls(), 0);
  assert.equal(h.manager.getCurrentRun(), undefined);
});

test("API starts one run, reports busy, and exposes its completed result", async () => {
  const h = harness();
  assert.deepEqual(h.request("GET", "/api/run"), { status: 200, body: { run: null } });
  assert.equal(h.calls(), 0);
  const started = h.post("/api/run");
  assert.equal(started.status, 202);
  assert.equal(started.body.run.status, "running");
  assert.equal(h.post("/api/run").status, 409);
  assert.equal(h.calls(), 1);
  assert.deepEqual(h.request("GET", "/api/run").body, started.body);
  h.finish({ status: "completed", steps: [], briefing: "Synthetic checkpoint briefing." });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const completed = h.request("GET", "/api/run").body.run;
  assert.equal(completed.id, started.body.run.id);
  assert.equal(completed.status, "completed");
  assert.equal(completed.result.briefing, "Synthetic checkpoint briefing.");
});

test("API cancellation targets the active ID and acknowledges pending cancellation", async () => {
  const h = harness();
  const absent = "/api/run/00000000-0000-0000-0000-000000000000/cancel";
  assert.equal(h.post(absent).status, 409);
  const id = h.post("/api/run").body.run.id;
  assert.equal(h.post(absent).status, 409);
  assert.equal(h.signal()?.aborted, false);
  const cancelled = h.post(`/api/run/${id}/cancel`);
  assert.equal(cancelled.status, 202);
  assert.equal(cancelled.body.message, "Cancellation requested. Waiting for the workflow to stop.");
  assert.equal(cancelled.body.run.status, "running");
  assert.equal(h.signal()?.aborted, true);
  assert.equal(h.post("/api/run").status, 409);
  h.finish({ status: "completed", steps: [], briefing: "Late briefing must be suppressed." });
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const final = h.request("GET", "/api/run").body.run;
  assert.equal(final.status, "cancelled");
  assert.equal(final.result.briefing, undefined);
  assert.equal(h.post(`/api/run/${id}/cancel`).status, 409);
});

test("page route serves HTML without starting a workflow", () => {
  const h = harness();
  const page = h.request("GET", "/");
  assert.equal(page.status, 200);
  assert.equal(page.body, renderWorkflowPage());
  assert.match(page.body, /id="start-workflow" type="button" disabled/);
  assert.match(page.body, /id="cancel-workflow" type="button" disabled/);
  assert.equal(h.request("GET", "/", { host: "example.com" }).status, 403);
  assert.equal(h.calls(), 0);
});

test("script route serves the fixed browser script and enforces the host check", () => {
  const h = harness();
  assert.deepEqual(h.request("GET", "/client.js"), {
    status: 200, body: "/* Synthetic browser script. */",
  });
  assert.equal(h.request("GET", "/client.js", { host: "example.com" }).status, 403);
  assert.equal(h.request("GET", "/../client.js").status, 404);
  assert.equal(h.post("/client.js").status, 404);
  assert.equal(h.calls(), 0);
});

test("unknown routes and unsupported methods never start a workflow", () => {
  const h = harness();
  for (const [method, url] of [
    ["GET", "/unknown"], ["GET", "/api/run?start=true"], ["OPTIONS", "/api/run"],
    ["DELETE", "/api/run"], ["GET", "/api/run/00000000-0000-0000-0000-000000000000/cancel"],
  ] as const) assert.equal(h.request(method, url).status, 404);
  assert.equal(h.post("/api/run/not-an-id/cancel").status, 404);
  assert.equal(h.post("/unknown").status, 404);
  assert.equal(h.calls(), 0);
});
