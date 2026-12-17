import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PNG } from "pngjs";
import { getCelticsPostImageHash } from "../celtics/reviewImage.js";
import {
  getCelticsPostImagePath,
  loadCelticsPostImage,
  saveCelticsPostImage,
} from "../celtics/reviewImageStorage.js";

const image = new PNG({ width: 1080, height: 1350 });
const png = PNG.sync.write(image);
image.data[0] = 255;
const secondPng = PNG.sync.write(image);
const setup = async (t: { after: (callback: () => Promise<void>) => void }) => {
  const directory = await mkdtemp(join(tmpdir(), "jarvis-review-images-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
};

test("image paths accept only lowercase SHA-256 identifiers", () => {
  assert.equal(getCelticsPostImagePath("images", "a".repeat(64)), join("images", `${"a".repeat(64)}.png`));
  for (const invalid of ["../file", "a".repeat(63), "A".repeat(64), "a".repeat(64) + ".png", ""]) {
    assert.throws(() => getCelticsPostImagePath("images", invalid), /identifier is invalid/);
  }
});

test("image storage saves exact bytes and reuses duplicates without temporary leftovers", async t => {
  const directory = await setup(t);
  const created = await saveCelticsPostImage(directory, png);
  assert.equal(created.status, "created");
  assert.equal(created.imageSha256, getCelticsPostImageHash(png));
  assert.deepEqual(await loadCelticsPostImage(directory, created.imageSha256), png);
  const filePath = getCelticsPostImagePath(directory, created.imageSha256);
  const before = await stat(filePath);
  assert.equal(before.mode & 0o777, 0o600);
  assert.equal((await saveCelticsPostImage(directory, png)).status, "existing");
  assert.equal((await stat(filePath)).mtimeMs, before.mtimeMs);
  assert.deepEqual(await readdir(directory), [`${created.imageSha256}.png`]);
});

test("invalid images do not create a storage directory", async t => {
  const root = await setup(t);
  const directory = join(root, "images");
  for (const bytes of [new Uint8Array(), png.subarray(0, 33)]) {
    await assert.rejects(saveCelticsPostImage(directory, bytes));
  }
  assert.deepEqual(await readdir(root), []);
  assert.equal(await loadCelticsPostImage(directory, "a".repeat(64)), undefined);
});

test("simultaneous identical imports publish a single complete image", async t => {
  const root = await setup(t);
  const directory = join(root, "images");
  const outcomes = await Promise.all(Array.from({ length: 3 }, () => saveCelticsPostImage(directory, png)));
  assert.equal(outcomes.filter(outcome => outcome.status === "created").length, 1);
  assert.equal(outcomes.filter(outcome => outcome.status === "existing").length, 2);
  assert.deepEqual(await readdir(directory), [`${getCelticsPostImageHash(png)}.png`]);
  assert.deepEqual(await loadCelticsPostImage(directory, outcomes[0]!.imageSha256), png);
});

test("corrupt stored bytes are rejected and never overwritten by a reimport", async t => {
  const directory = await setup(t);
  const hash = getCelticsPostImageHash(png);
  const path = getCelticsPostImagePath(directory, hash);
  await writeFile(path, "corrupt image");
  await assert.rejects(loadCelticsPostImage(directory, hash), /does not match/);
  await assert.rejects(saveCelticsPostImage(directory, png), /does not match/);
  assert.equal(await readFile(path, "utf8"), "corrupt image");
  assert.deepEqual(await readdir(directory), [`${hash}.png`]);
});

test("changed images are separate artifacts and do not replace the previous PNG", async t => {
  const directory = await setup(t);
  const first = await saveCelticsPostImage(directory, png);
  const second = await saveCelticsPostImage(directory, secondPng);
  assert.notEqual(first.imageSha256, second.imageSha256);
  assert.deepEqual(await loadCelticsPostImage(directory, first.imageSha256), png);
  assert.deepEqual(await loadCelticsPostImage(directory, second.imageSha256), secondPng);
  assert.equal((await readdir(directory)).length, 2);
});

test("storage snapshots caller bytes before its first asynchronous operation", async t => {
  const directory = await setup(t);
  const input = Buffer.from(png);
  const operation = saveCelticsPostImage(directory, input);
  input.fill(0);
  const saved = await operation;
  assert.deepEqual(await loadCelticsPostImage(directory, saved.imageSha256), png);
});

test("non-file destinations and file-system errors are not treated as missing images", async t => {
  const directory = await setup(t);
  const hash = getCelticsPostImageHash(png);
  await mkdir(getCelticsPostImagePath(directory, hash));
  await assert.rejects(loadCelticsPostImage(directory, hash), /invalid or too large/);
  await assert.rejects(saveCelticsPostImage(directory, png));
  const blocked = join(directory, "blocked");
  await writeFile(blocked, "not a directory");
  await assert.rejects(saveCelticsPostImage(blocked, png));
  assert.equal(await readFile(blocked, "utf8"), "not a directory");
});
