import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { parseHandoffContent } from "../workflows/handoffValidation.js";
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
      if (name === "./handoffValidation.js") return { parseHandoffContent };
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

test("handoff store serializes saves and loads after already queued saves", async () => {
  const h = harness();
  const first = h.store.save(" First note ");
  const second = h.store.save("Second note");
  const loaded = h.store.load();
  await flush();
  assert.equal(h.writes.length, 1);
  assert.equal(h.reads(), 0);
  assert.equal(h.writes[0]!.file.note?.content, "First note");
  h.writes[0]!.pending.resolve();
  const note = await first;
  assert.equal(new Date(note.updatedAt).toISOString(), note.updatedAt);
  await flush();
  assert.equal(h.writes.length, 2);
  assert.equal(h.reads(), 0);
  h.writes[1]!.pending.resolve();
  const secondNote = await second;
  assert.deepEqual(await loaded, structuredClone(secondNote));
});

test("a failed save reaches its caller while the next queued save can recover", async () => {
  const h = harness();
  const failure = new Error("Synthetic disk failure");
  const failed = assert.rejects(h.store.save("First note"), error => error === failure);
  const second = h.store.save("Second note");
  await flush();
  h.writes[0]!.pending.reject(failure);
  await failed;
  await flush();
  assert.equal(h.writes.length, 2);
  h.writes[1]!.pending.resolve();
  await second;
  assert.equal((await h.store.load())?.content, "Second note");
});

test("invalid content never reaches storage and a fresh store has no note", async () => {
  const h = harness();
  assert.equal(await h.store.load(), null);
  await assert.rejects(h.store.save(" \n "), { message: "The handoff note must contain between 1 and 2000 characters." });
  assert.equal(h.writes.length, 0);
});
