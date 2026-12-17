import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { PNG } from "pngjs";
import { buildCanvaGameText } from "../canva/scorecard.js";
import { validateCelticsPostImage } from "../celtics/reviewImage.js";
import type { CelticsRenderInput } from "../celtics/renderTypes.js";

const input: CelticsRenderInput = {
  photoPath: "/synthetic/photo with spaces.png",
  draft: {
    id: "espn-401910107", caption: "Synthetic caption", createdAt: "2026-12-15T12:00:00.000Z",
    game: {
      provider: "espn", gameId: "401910107", status: "final", startsAt: "2026-12-15T00:30:00.000Z", overtimePeriods: 0,
      homeTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 134 },
      awayTeam: { id: "27", displayName: "Washington Wizards", abbreviation: "WSH", score: 103 },
      sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910107", verifiedAt: "2026-12-15T12:00:00.000Z",
    },
  },
};
const png = PNG.sync.write(new PNG({ width: 1080, height: 1350 }));

function harness() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: (signal: string) => { killed.push(signal); return true; },
  });
  const killed: string[] = [];
  let launches = 0;
  let timer: (() => void) | undefined;
  const imports: Record<string, unknown> = {
    "node:child_process": { spawn: (executable: string, args: string[], options: object) => {
      launches++;
      assert.equal(executable, "/synthetic/python");
      assert.deepEqual(Array.from(args), ["-B", "/synthetic/render.py"]);
      assert.equal(JSON.stringify(options), '{"stdio":"pipe"}');
      return child;
    } },
    "./config.js": { celticsRendererPythonPath: "/synthetic/python", celticsRendererWorkerPath: "/synthetic/render.py" },
    "../canva/scorecard.js": { buildCanvaGameText },
    "./reviewImage.js": { validateCelticsPostImage },
  };
  const module = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../celtics/render.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module, exports: module.exports, Buffer, DOMException,
    require: (name: string) => {
      assert.ok(name in imports, `Unexpected import: ${name}`);
      return imports[name];
    },
    setTimeout: (callback: () => void, ms: number) => { assert.equal(ms, 30_000); timer = callback; return 1; },
    clearTimeout: () => { timer = undefined; },
  });
  const api = module.exports as typeof import("../celtics/render.js");
  return { ...api, child, killed, launches: () => launches, hasTimer: () => !!timer, timeout: () => timer?.() };
}

test("renderer bridge sends exact worker fields and validates combined binary output", async () => {
  const h = harness();
  const controller = new AbortController();
  const result = h.renderCelticsPost(input, controller.signal);
  assert.deepEqual(JSON.parse(h.child.stdin.read().toString()), {
    photoPath: input.photoPath,
    text: { boston: "134", opponent: "103", nickname: "WIZARDS", date: "DEC 14, 2026", status: "FINAL" },
  });
  assert.equal(h.child.stdin.writableEnded, true);
  h.child.stdout.emit("data", png.subarray(0, 20));
  h.child.stdout.emit("data", png.subarray(20));
  h.child.emit("close", 0);
  assert.deepEqual((await result).png, png);
  assert.equal(h.hasTimer(), false);
  controller.abort();
  assert.deepEqual(h.killed, []);
});

test("renderer bridge rejects pre-cancelled or invalid games before launching", async () => {
  const h = harness();
  await assert.rejects(h.renderCelticsPost(input, AbortSignal.abort()), { name: "AbortError" });
  const invalid = structuredClone(input);
  invalid.draft.game.status = "live" as "final";
  await assert.rejects(h.renderCelticsPost(invalid), /verified final/);
  assert.equal(h.launches(), 0);
});

test("renderer bridge cancels active work and ignores late output", async () => {
  const h = harness();
  const controller = new AbortController();
  const result = h.renderCelticsPost(input, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
  h.child.stdout.emit("data", png);
  h.child.emit("close", 0);
  assert.deepEqual(h.killed, ["SIGKILL"]);
  assert.equal(h.hasTimer(), false);
});

test("renderer bridge times out and removes cancellation handling", async () => {
  const h = harness();
  const controller = new AbortController();
  const result = h.renderCelticsPost(input, controller.signal);
  h.timeout();
  await assert.rejects(result, /timed out/);
  controller.abort();
  assert.deepEqual(h.killed, ["SIGKILL"]);
  assert.equal(h.hasTimer(), false);
});

test("renderer bridge rejects oversized output before retaining it", async () => {
  const h = harness();
  const result = h.renderCelticsPost(input);
  h.child.stdout.emit("data", Buffer.alloc(10_485_761));
  await assert.rejects(result, /10 MB limit/);
  assert.deepEqual(h.killed, ["SIGKILL"]);
  assert.equal(h.hasTimer(), false);
});

test("renderer bridge rejects broken pipes, process errors, nonzero exits, and corrupt PNGs", async () => {
  for (const failure of ["stdin", "process", "exit", "png"]) {
    const h = harness();
    const result = h.renderCelticsPost(input);
    if (failure === "stdin") h.child.stdin.emit("error", new Error("synthetic private details"));
    if (failure === "process") h.child.emit("error", new Error("synthetic private details"));
    if (failure === "exit") h.child.emit("close", 1);
    if (failure === "png") { h.child.stdout.emit("data", Buffer.from("not a PNG")); h.child.emit("close", 0); }
    await assert.rejects(result, (error: Error) => !error.message.includes("private details"));
    assert.equal(h.hasTimer(), false);
    assert.deepEqual(h.killed, ["SIGKILL"]);
  }
});
