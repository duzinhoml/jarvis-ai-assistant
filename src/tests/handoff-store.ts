import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseHandoffSaveRequest } from "../workflows/handoffValidation.js";
import { getHandoffRevision } from "../workflows/handoffRevision.js";
import type { CodingSessionHandoffFile } from "../workflows/handoffTypes.js";

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

function harness() {
  const writes: { file: CodingSessionHandoffFile; pending: ReturnType<typeof deferred<void>> }[] = [];
  let stored: CodingSessionHandoffFile = { version: 1, note: null };
  let reads = 0;
  const moduleObject = { exports: {} };
  const code = transformSync(readFileSync(new URL("../workflows/handoffStore.ts", import.meta.url), "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
  }).code;
  runInNewContext(code, {
    module: moduleObject, exports: moduleObject.exports,
    require(name: string) {
      if (name === "./handoffValidation.js") return { parseHandoffSaveRequest };
      if (name === "./handoffRevision.js") return { getHandoffRevision };
      assert.equal(name, "./handoffStorage.js");
      return {
        loadCodingSessionHandoffFile: async () => { reads++; return structuredClone(stored); },
        saveCodingSessionHandoffFile: async (path: string, file: CodingSessionHandoffFile) => {
          assert.equal(path, "/synthetic/handoff.json");
          const pending = deferred<void>();
          writes.push({ file, pending });
          await pending.promise;
          stored = structuredClone(file);
        },
      };
    },
  });
  const store = (moduleObject.exports as typeof import("../workflows/handoffStore.js"))
    .createCodingSessionHandoffStore("/synthetic/handoff.json");
  return { store, writes, reads: () => reads };
}

async function flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); }

test("competing guarded saves from an empty store accept only the first", async () => {
  const h = harness();
  const first = h.store.saveIfCurrent({ content: "First note", expectedRevision: null });
  const second = h.store.saveIfCurrent({ content: "Second note", expectedRevision: null });
  await flush();
  assert.equal(h.writes.length, 1);
  h.writes[0]!.pending.resolve();
  const saved = await first;
  assert.equal(saved.status, "saved");
  assert.equal(saved.snapshot.note?.content, "First note");
  assert.equal(saved.snapshot.revision, getHandoffRevision(saved.snapshot.note));
  const conflict = await second;
  assert.equal(conflict.status, "conflict");
  assert.deepEqual(structuredClone(conflict.snapshot), structuredClone(saved.snapshot));
  assert.equal(h.writes.length, 1);
});

test("a matching revision permits an update while its stale predecessor cannot overwrite it", async () => {
  const h = harness();
  const initial = h.store.saveIfCurrent({ content: "Initial", expectedRevision: null });
  await flush(); h.writes[0]!.pending.resolve();
  const baseline = (await initial).snapshot;
  const updating = h.store.saveIfCurrent({ content: "Updated", expectedRevision: baseline.revision });
  await flush(); h.writes[1]!.pending.resolve();
  const updated = await updating;
  assert.equal(updated.status, "saved");
  assert.notEqual(updated.snapshot.revision, baseline.revision);
  const stale = await h.store.saveIfCurrent({ content: "Stale draft", expectedRevision: baseline.revision });
  assert.equal(stale.status, "conflict");
  assert.equal(stale.snapshot.note?.content, "Updated");
  assert.equal(h.writes.length, 2);
  stale.snapshot.note!.content = "Mutated response";
  assert.equal((await h.store.load())?.content, "Updated");
});

test("failed guarded writes preserve the revision and leave later saves usable", async () => {
  const h = harness();
  const error = new Error("Synthetic write failure");
  const rejected = assert.rejects(h.store.saveIfCurrent({ content: "Failed note", expectedRevision: null }), value => value === error);
  const recovery = h.store.saveIfCurrent({ content: "Recovery", expectedRevision: null });
  await flush(); h.writes[0]!.pending.reject(error);
  await rejected; await flush();
  assert.equal(h.writes.length, 2);
  h.writes[1]!.pending.resolve();
  assert.equal((await recovery).status, "saved");
  assert.equal((await h.store.loadSnapshot()).note?.content, "Recovery");
});

test("guarded saves reject missing revisions before storage access", async () => {
  const h = harness();
  await assert.rejects(h.store.saveIfCurrent({ content: "Missing revision" }),
    { message: "A valid handoff note and expected revision are required." });
  assert.equal(h.reads(), 0);
  assert.equal(h.writes.length, 0);
});

test("snapshot loading returns matching note revisions and independent note copies", async () => {
  const h = harness();
  assert.deepEqual(structuredClone(await h.store.loadSnapshot()), { note: null, revision: null });
  const saving = h.store.saveIfCurrent({ content: "Next: Review.", expectedRevision: null });
  const loading = h.store.loadSnapshot();
  await flush();
  h.writes[0]!.pending.resolve();
  const note = (await saving).snapshot.note!;
  const snapshot = await loading;
  assert.equal(snapshot.revision, getHandoffRevision(note));
  assert.deepEqual(snapshot.note, structuredClone(note));
  snapshot.note!.content = "Changed snapshot";
  assert.equal((await h.store.loadSnapshot()).note?.content, "Next: Review.");
});

test("invalid content never reaches storage and a fresh store has no note", async () => {
  const h = harness();
  assert.equal(await h.store.load(), null);
  await assert.rejects(h.store.saveIfCurrent({ content: " \n ", expectedRevision: null }), { message: "A valid handoff note and expected revision are required." });
  assert.equal(h.writes.length, 0);
});
