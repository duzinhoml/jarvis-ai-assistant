import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadCelticsDraftFile, saveCelticsDraftFile } from "../celtics/storage.js";
import { buildCelticsFinalScoreDraft } from "../celtics/draft.js";
import type { CelticsDraftFile, VerifiedCelticsGame } from "../celtics/types.js";

function draft() {
  const game: VerifiedCelticsGame = {
    provider: "espn", gameId: "401910098", status: "final", startsAt: "2026-12-13T20:00:00.000Z", overtimePeriods: 0,
    homeTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
    awayTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/401910098", verifiedAt: "2026-12-14T12:00:00.000Z",
  };
  return buildCelticsFinalScoreDraft(game, "2026-12-14T12:01:00.000Z")!;
}

test("missing draft storage is empty without creating a file", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  assert.deepEqual(await loadCelticsDraftFile(path), { version: 3, drafts: [] });
  await assert.rejects(readFile(path), { code: "ENOENT" });
});

test("draft storage creates directories and round-trips complete drafts without leftover temporary files", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "nested", "drafts.json");
  const file: CelticsDraftFile = { version: 3, drafts: [draft()] };
  await saveCelticsDraftFile(path, file);
  assert.deepEqual(await loadCelticsDraftFile(path), file);
  await saveCelticsDraftFile(path, { version: 3, drafts: [] });
  assert.deepEqual(await loadCelticsDraftFile(path), { version: 3, drafts: [] });
  assert.deepEqual(await readdir(join(directory, "nested")), ["drafts.json"]);
});

test("corrupt draft files are rejected and remain untouched", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  for (const content of ["{", '{"version":1,"drafts":[]}', JSON.stringify({ version: 3, drafts: [draft(), draft()] })]) {
    await writeFile(path, content);
    await assert.rejects(loadCelticsDraftFile(path));
    assert.equal(await readFile(path, "utf8"), content);
  }
});

test("invalid save data cannot overwrite stored drafts", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "drafts.json");
  await saveCelticsDraftFile(path, { version: 3, drafts: [draft()] });
  const original = await readFile(path, "utf8");
  await assert.rejects(saveCelticsDraftFile(path, { version: 3, drafts: [draft(), draft()] }),
    { message: "Cannot save invalid Celtics drafts." });
  assert.equal(await readFile(path, "utf8"), original);
});

test("failed replacement cleans temporary files and preserves the destination", async context => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "existing-directory"); await mkdir(path);
  await assert.rejects(saveCelticsDraftFile(path, { version: 3, drafts: [] }));
  assert.deepEqual(await readdir(directory), ["existing-directory"]);
  assert.deepEqual(await readdir(path), []);
  await assert.rejects(loadCelticsDraftFile(path), { code: "EISDIR" });
});
