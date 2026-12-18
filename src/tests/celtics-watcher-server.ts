import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { RequestListener, IncomingHttpHeaders } from "node:http";
import { createWorkflowServer } from "../web/server.js";
import { createCelticsWatcher } from "../celtics/watcher.js";

function harness(unavailable = false) {
  let checks = 0;
  let closing = false;
  const watcher = createCelticsWatcher({ check: async () => { checks++; return { status: "not_found" }; }, now: Date.now, intervalMs: 60_000 });
  type Dependencies = NonNullable<Parameters<typeof createWorkflowServer>[5]>;
  const server = createWorkflowServer({} as Parameters<typeof createWorkflowServer>[0], "http://127.0.0.1:3210", () => closing,
    "https://jarvis.example.ts.net", undefined, { manager: {}, service: {}, ...(unavailable ? {} : { watcher }) } as unknown as Dependencies);
  const listener = server.listeners("request")[0] as RequestListener;
  async function request(method: string, path = "/api/celtics/watcher", headers: IncomingHttpHeaders = {}) {
    const incoming = Object.assign(new EventEmitter(), { method, url: path, resume() {}, headers: {
      host: "127.0.0.1:3210", ...(method === "POST" ? { origin: "http://127.0.0.1:3210", "x-jarvis-request": "workflow" } : {}), ...headers,
    } });
    const response = { statusCode: 0, body: "", headers: {} as Record<string, string>,
      setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
      end(value: string) { this.body = value; },
    };
    await listener(incoming as never, response as never);
    assert.equal(response.headers["cache-control"], "no-store");
    return { ...response, data: JSON.parse(response.body) };
  }
  return { request, checks: () => checks, watcher, close: () => { closing = true; watcher.stop(); } };
}

test("watcher status is read-only and explicit start/stop controls checking", async () => {
  const h = harness();
  try {
    assert.equal((await h.request("GET")).data.watcher.enabled, false);
    assert.equal(h.checks(), 0);
    assert.equal((await h.request("POST", "/api/celtics/watcher/start")).data.watcher.enabled, true);
    assert.equal(h.checks(), 1);
    await h.request("POST", "/api/celtics/watcher/start");
    assert.equal(h.checks(), 1);
    assert.equal((await h.request("POST", "/api/celtics/watcher/stop")).data.watcher.enabled, false);
  } finally { h.close(); }
});

test("watcher mutations reject untrusted origins and missing request headers", async () => {
  const h = harness();
  try {
    for (const headers of [{ host: "evil.example" }, { origin: "https://evil.example" }, { "x-jarvis-request": "" }]) {
      assert.equal((await h.request("POST", "/api/celtics/watcher/start", headers)).statusCode, 403);
    }
    assert.equal(h.checks(), 0);
    const headers = { host: "jarvis.example.ts.net", origin: "https://jarvis.example.ts.net" };
    assert.equal((await h.request("POST", "/api/celtics/watcher/start", headers)).statusCode, 200);
  } finally { h.close(); }
});

test("watcher routes reject wrong methods, missing configuration and shutdown", async () => {
  const h = harness();
  assert.equal((await h.request("GET", "/api/celtics/watcher/start")).statusCode, 405);
  assert.equal((await h.request("POST")).statusCode, 405);
  assert.equal(h.checks(), 0);
  h.close();
  assert.equal((await h.request("POST", "/api/celtics/watcher/start")).statusCode, 503);
  const missing = harness(true);
  assert.equal((await missing.request("GET")).statusCode, 503);
  missing.close();
});
