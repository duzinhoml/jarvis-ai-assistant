import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCelticsDraftStore } from "../celtics/store.js";
import { saveCelticsDraftFile } from "../celtics/storage.js";
import { buildCelticsFinalScoreDraft } from "../celtics/draft.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseStoredCelticsDraft } from "../celtics/draftValidation.js";
import { celticsCandidatesAgree } from "../celtics/verification.js";
import type { CelticsDraftFile } from "../celtics/types.js";

function simulatedStore(onLoad: () => Promise<void> = async () => {}) {
  let file: CelticsDraftFile = { version: 3, drafts: [] };
  let reads = 0;
  let writes = 0;
  const moduleObject = { exports: {} };
  runInNewContext(transformSync(readFileSync(new URL("../celtics/store.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code, {
    module: moduleObject, exports: moduleObject.exports, structuredClone,
    require(name: string) {
      if (name === "./draftValidation.js") return { parseStoredCelticsDraft };
      if (name === "./verification.js") return { celticsCandidatesAgree };
      assert.equal(name, "./storage.js");
      return {
        loadCelticsDraftFile: async () => { reads++; await onLoad(); return structuredClone(file); },
        saveCelticsDraftFile: async (_path: string, value: CelticsDraftFile) => { writes++; file = structuredClone(value); },
      };
    },
  });
  return { store: (moduleObject.exports as typeof import("../celtics/store.js")).createCelticsDraftStore("/synthetic/drafts.json"),
    reads: () => reads, writes: () => writes };
}

function draft(gameId: string) {
  const game: VerifiedCelticsGame = {
    provider: "espn", gameId, status: "final", startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
    homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
    awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
    sourceUrl: `https://www.espn.com/nba/game/_/gameId/${gameId}`, verifiedAt: "2026-12-14T12:00:00.000Z",
  };
  return buildCelticsFinalScoreDraft(game, "2026-12-14T12:01:00.000Z")!;
}

test("pre-aborted draft saves never access storage", async () => {
  const h = simulatedStore();
  const controller = new AbortController(); const reason = new Error("Synthetic cancellation");
  controller.abort(reason);
  await assert.rejects(h.store.saveIfNew(draft("100"), controller.signal), error => error === reason);
  assert.equal(h.reads(), 0); assert.equal(h.writes(), 0);
});

test("cancellation during draft loading prevents a write and the queue remains usable", async () => {
  const controller = new AbortController(); const reason = new Error("Synthetic cancellation during read");
  const h = simulatedStore(async () => { controller.abort(reason); });
  await assert.rejects(h.store.saveIfNew(draft("100"), controller.signal), error => error === reason);
  assert.equal(h.writes(), 0);
  assert.equal((await h.store.saveIfNew(draft("101"))).status, "created");
});

test("a cancelled queued save cannot run after an earlier save completes", async () => {
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const h = simulatedStore(async () => { entered(); await gate; });
  const first = h.store.saveIfNew(draft("100"));
  await started;
  const controller = new AbortController(); const reason = new Error("Synthetic queued cancellation");
  const rejected = assert.rejects(h.store.saveIfNew(draft("101"), controller.signal), error => error === reason);
  controller.abort(reason);
  release();
  await first; await rejected;
  assert.equal(h.reads(), 1); assert.equal(h.writes(), 1);
  assert.equal((await h.store.list()).length, 1);
});

test("a new draft store lists no drafts and returns undefined for missing IDs", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-store-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const store = createCelticsDraftStore(join(directory, "drafts.json"));
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.getById("espn-100"), undefined);
});

test("draft lookup finds the requested ID and does not mutate stored values", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-store-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  const first = draft("100"); const second = draft("101");
  await saveCelticsDraftFile(path, { version: 3, drafts: [first, second] });
  const store = createCelticsDraftStore(path);
  const found = await store.getById(second.id);
  assert.deepEqual(found, second);
  assert.equal(await store.getById("espn-missing"), undefined);
  found!.id = "Mutated copy";
  found!.game.awayTeam.score = 999;
  assert.deepEqual(await store.list(), [first, second]);
});

test("concurrent same-game requests create one draft and later stores reuse its original contents", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-store-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  const store = createCelticsDraftStore(path);
  const input = draft("100");
  const first = store.saveIfNew(input);
  const repeat = store.saveIfNew(input);
  const anotherGame = store.saveIfNew(draft("101"));
  const listed = store.list();
  assert.equal((await first).status, "created");
  assert.equal((await repeat).status, "existing");
  assert.equal((await anotherGame).status, "created");
  assert.equal((await listed).length, 2);
  const laterGame = { ...input.game, verifiedAt: "2026-12-14T12:02:00.000Z" };
  const laterDraft = buildCelticsFinalScoreDraft(laterGame, "2026-12-14T12:03:00.000Z")!;
  const restarted = createCelticsDraftStore(path);
  const result = await restarted.saveIfNew(laterDraft);
  assert.equal(result.status, "existing");
  assert.deepEqual(result.draft, input);
  result.draft.game.awayTeam.score = 999;
  assert.equal((await restarted.getById(input.id))?.game.awayTeam.score, 115);
  assert.equal((await restarted.list()).length, 2);
});

test("changed verified facts preserve the original draft and report source_changed", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-store-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  const store = createCelticsDraftStore(path);
  const initial = draft("100");
  await store.saveIfNew(initial);
  const originalFile = await readFile(path, "utf8");
  const updatedGame = structuredClone(initial.game); updatedGame.awayTeam.score = 116;
  const updatedDraft = buildCelticsFinalScoreDraft(updatedGame, initial.createdAt)!;
  const result = await store.saveIfNew(updatedDraft);
  assert.equal(result.status, "source_changed");
  assert.deepEqual(result.draft, initial);
  assert.equal(await readFile(path, "utf8"), originalFile);
});

test("corrupt storage is not overwritten and a failed operation does not poison the queue", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-store-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  const store = createCelticsDraftStore(path);
  await writeFile(path, "{");
  await assert.rejects(store.saveIfNew(draft("100")));
  assert.equal(await readFile(path, "utf8"), "{");
  await saveCelticsDraftFile(path, { version: 3, drafts: [] });
  assert.equal((await store.saveIfNew(draft("100"))).status, "created");
  await assert.rejects(store.saveIfNew({}), { message: "Cannot store an invalid Celtics draft." });
  assert.equal((await store.list()).length, 1);
});
