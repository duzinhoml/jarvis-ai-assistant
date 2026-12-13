import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCodingSessionHandoffFile, saveCodingSessionHandoffFile } from "../workflows/handoffStorage.js";
import type { CodingSessionHandoffFile } from "../workflows/handoffTypes.js";

test("handoff saver creates parent directories and replaces a note with validated content", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "nested", "handoff.json");
  await saveCodingSessionHandoffFile(path, { version: 1, note: null });
  const file: CodingSessionHandoffFile = {
    version: 1, note: { content: "  Next: Notes.\nKeep line breaks.  ", updatedAt: "2026-12-13T15:30:00.000Z" },
  };
  await saveCodingSessionHandoffFile(path, file);
  assert.deepEqual(await loadCodingSessionHandoffFile(path), {
    version: 1, note: { ...file.note, content: "Next: Notes.\nKeep line breaks." },
  });
  assert.deepEqual(await readdir(join(directory, "nested")), ["handoff.json"]);
});

test("invalid save input neither creates directories nor overwrites an existing note", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const invalid = { version: 2, note: null } as unknown as CodingSessionHandoffFile;
  await assert.rejects(saveCodingSessionHandoffFile(join(directory, "missing", "handoff.json"), invalid),
    { message: "Cannot save an invalid coding-session handoff file." });
  assert.deepEqual(await readdir(directory), []);
  const path = join(directory, "handoff.json");
  await saveCodingSessionHandoffFile(path, { version: 1, note: null });
  const original = await readFile(path, "utf8");
  await assert.rejects(saveCodingSessionHandoffFile(path, invalid));
  assert.equal(await readFile(path, "utf8"), original);
});

test("failed replacement removes its temporary file and preserves the destination", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, "existing-directory");
  await mkdir(destination);
  await assert.rejects(saveCodingSessionHandoffFile(destination, { version: 1, note: null }));
  assert.deepEqual(await readdir(directory), ["existing-directory"]);
  assert.deepEqual(await readdir(destination), []);
});

test("missing handoff storage returns an empty file without creating one", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "handoff.json");
  assert.deepEqual(await loadCodingSessionHandoffFile(path), { version: 1, note: null });
  await assert.rejects(readFile(path), { code: "ENOENT" });
});

test("handoff loader reads valid saved content and a valid empty note", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "handoff.json");
  for (const note of [null, { content: "Completed: Goals.\nNext: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" }]) {
    const file = { version: 1, note };
    await writeFile(path, JSON.stringify(file));
    assert.deepEqual(await loadCodingSessionHandoffFile(path), file);
  }
});

test("handoff loader rejects corrupted JSON and invalid files without changing them", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "handoff.json");
  for (const content of ["{", '{"version":2,"note":null}', '{"version":1,"note":{}}']) {
    await writeFile(path, content);
    await assert.rejects(loadCodingSessionHandoffFile(path));
    assert.equal(await readFile(path, "utf8"), content);
  }
});

test("handoff loader propagates read failures other than missing files", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-handoff-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  await assert.rejects(loadCodingSessionHandoffFile(directory), { code: "EISDIR" });
});
