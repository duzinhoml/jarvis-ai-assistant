import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

type Response = { ok: boolean; json: () => Promise<unknown> };
function harness(fetcher: (url: string, signal: AbortSignal) => Promise<Response>) {
  const timeouts: AbortController[] = [];
  const moduleObject = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../celtics/source.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module: moduleObject, exports: moduleObject.exports, URL,
    AbortSignal: {
      timeout(milliseconds: number) {
        assert.equal(milliseconds, 10000);
        const controller = new AbortController(); timeouts.push(controller); return controller.signal;
      },
      any: (signals: AbortSignal[]) => AbortSignal.any(signals),
    },
    fetch: (url: string | URL, options: { signal: AbortSignal }) => fetcher(String(url), options.signal),
  });
  return { source: moduleObject.exports as typeof import("../celtics/source.js"), timeouts };
}

test("schedule fetch uses the fixed public endpoint and returns untrusted JSON", async () => {
  const data = { team: { id: "2" }, events: [] };
  const h = harness(async (url, signal) => {
    assert.equal(url, "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/2/schedule");
    assert.equal(signal.aborted, false);
    return { ok: true, json: async () => data };
  });
  assert.equal(await h.source.fetchCelticsSchedule(), data);
});

test("scoreboard fetch adds the date parameter and returns untrusted JSON", async () => {
  const data = { events: [] };
  const h = harness(async (url, signal) => {
    assert.equal(url, "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=20261213");
    assert.equal(signal.aborted, false);
    return { ok: true, json: async () => data };
  });
  assert.equal(await h.source.fetchEspnScoreboard("20261213"), data);
});

test("scoreboard dates reject invalid input before starting a request", async () => {
  let calls = 0;
  const h = harness(async () => { calls++; throw new Error("Unexpected request"); });
  for (const date of ["", "2026-12-13", "2026121", "202612133", "20261213&extra=true", "20261213\n"]) {
    await assert.rejects(h.source.fetchEspnScoreboard(date), { message: "The scoreboard date must use YYYYMMDD." });
  }
  assert.equal(calls, 0);
});

test("scoreboard HTTP errors and malformed JSON do not produce usable results", async () => {
  const unavailable = harness(async () => ({ ok: false, json: async () => { throw new Error("Unexpected parsing"); } }));
  await assert.rejects(unavailable.source.fetchEspnScoreboard("20261213"), { message: "The Celtics scoreboard source is unavailable." });
  const error = new Error("Synthetic invalid JSON");
  const malformed = harness(async () => ({ ok: true, json: async () => { throw error; } }));
  await assert.rejects(malformed.source.fetchEspnScoreboard("20261213"), value => value === error);
});

test("schedule HTTP failures do not parse or expose the response body", async () => {
  const h = harness(async () => ({ ok: false, json: async () => { throw new Error("Must not parse failure body"); } }));
  await assert.rejects(h.source.fetchCelticsSchedule(), { message: "The Celtics schedule source is unavailable." });
});

test("schedule fetch propagates transport and JSON failures", async () => {
  for (const phase of ["transport", "json"]) {
    const error = new Error(`Synthetic ${phase} failure`);
    const h = harness(async () => {
      if (phase === "transport") throw error;
      return { ok: true, json: async () => { throw error; } };
    });
    await assert.rejects(h.source.fetchCelticsSchedule(), value => value === error);
  }
});

test("caller cancellation and the source deadline both abort the pending request", async () => {
  for (const cause of ["caller", "timeout"]) {
    const controller = new AbortController();
    const h = harness((_url, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    const pending = h.source.fetchCelticsSchedule(controller.signal);
    const error = new Error(`Synthetic ${cause} cancellation`);
    const rejected = assert.rejects(pending, value => value === error);
    if (cause === "caller") controller.abort(error);
    else h.timeouts[0]!.abort(error);
    await rejected;
  }
});
