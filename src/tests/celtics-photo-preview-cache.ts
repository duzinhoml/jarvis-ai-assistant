import test from "node:test";
import assert from "node:assert/strict";
import { createCelticsPhotoPreviewCache } from "../celtics/photoPreviewCache.js";
import type { CelticsDecodedPhoto, CelticsPhotoMatch } from "../celtics/photoTypes.js";

const match = (gameId = "123"): CelticsPhotoMatch => ({
  gameId, opponentMentioned: true, photo: {
    id: "456", postId: "456", imageUrl: "https://example.fbcdn.net/photo.jpg?private=synthetic",
    sourceUrl: "https://www.instagram.com/p/EXAMPLE/", postedAt: "2026-12-17T02:00:00.000Z", caption: "Nets",
  },
});
const photo = (bytes = new Uint8Array([1, 2, 3])): CelticsDecodedPhoto => ({ bytes, contentType: "image/png", width: 2, height: 3 });

test("preview cache creates public metadata without exposing image URLs or bytes and isolates games", () => {
  const cache = createCelticsPhotoPreviewCache(() => 1000);
  const preview = cache.add("espn-123", match(), photo());
  assert.match(preview.id, /^[0-9a-f-]{36}$/);
  assert.equal(preview.draftId, "espn-123");
  assert.equal(preview.sourceUrl, match().photo.sourceUrl);
  assert.doesNotMatch(JSON.stringify(preview), /private|imageUrl|bytes/);
  assert.deepEqual(cache.list("espn-123"), [preview]);
  assert.deepEqual(cache.list("espn-999"), []);
  assert.equal(cache.get("espn-999", preview.id), undefined);
  assert.equal(cache.get("espn-123", "missing"), undefined);
});

test("preview cache copies input, add results, and get results including nested bytes", () => {
  const cache = createCelticsPhotoPreviewCache();
  const source = photo();
  const preview = cache.add("espn-123", match(), source);
  const id = preview.id;
  source.bytes[0] = 99;
  source.width = 99;
  preview.caption = "Changed";
  const first = cache.get("espn-123", id)!;
  assert.equal(first.photo.bytes[0], 1);
  assert.equal(first.photo.width, 2);
  assert.equal(first.preview.caption, "Nets");
  first.photo.bytes[0] = 88;
  first.photo.height = 88;
  first.preview.caption = "Changed again";
  const second = cache.get("espn-123", id)!;
  assert.equal(second.photo.bytes[0], 1);
  assert.equal(second.photo.height, 3);
  assert.equal(second.preview.caption, "Nets");
});

test("preview cache list returns metadata copies that cannot mutate the stored entry", () => {
  const cache = createCelticsPhotoPreviewCache();
  const preview = cache.add("espn-123", match(), photo());
  const listed = cache.list("espn-123");
  listed[0]!.caption = "Changed via list";
  listed[0]!.draftId = "espn-999";
  assert.equal(cache.get("espn-123", preview.id)?.preview.caption, "Nets");
  assert.equal(cache.list("espn-123").length, 1);
});

test("preview cache expires at ten minutes and reads do not renew expiry", () => {
  let clock = 1000;
  const cache = createCelticsPhotoPreviewCache(() => clock);
  const preview = cache.add("espn-123", match(), photo());
  clock += 600_000 - 1;
  assert.ok(cache.get("espn-123", preview.id));
  clock++;
  assert.equal(cache.get("espn-123", preview.id), undefined);
  assert.deepEqual(cache.list("espn-123"), []);
  assert.ok(cache.add("espn-123", match(), photo()));
});

test("preview cache evicts oldest entries at its eight-photo limit", () => {
  const cache = createCelticsPhotoPreviewCache();
  const ids = Array.from({ length: 9 }, () => cache.add("espn-123", match(), photo()).id);
  assert.equal(cache.get("espn-123", ids[0]!), undefined);
  assert.equal(cache.list("espn-123").length, 8);
  for (const id of ids.slice(1)) assert.ok(cache.get("espn-123", id));
});

test("preview cache enforces its forty-MiB total and recovers capacity after expiry", () => {
  let clock = 0;
  const cache = createCelticsPhotoPreviewCache(() => clock);
  const large = photo(new Uint8Array(10_485_760));
  const ids = Array.from({ length: 5 }, () => cache.add("espn-123", match(), large).id);
  assert.equal(cache.list("espn-123").length, 4);
  assert.equal(cache.get("espn-123", ids[0]!), undefined);
  clock = 600_000;
  assert.deepEqual(cache.list("espn-123"), []);
  assert.ok(cache.add("espn-123", match(), large));
  assert.equal(cache.list("espn-123").length, 1);
});

test("preview cache rejects a wrong game, empty image or oversized image before eviction", () => {
  const cache = createCelticsPhotoPreviewCache();
  const preview = cache.add("espn-123", match(), photo());
  assert.throws(() => cache.add("espn-999", match(), photo()), /does not belong/);
  assert.throws(() => cache.add("espn-123", match(), photo(new Uint8Array())), /empty/);
  assert.throws(() => cache.add("espn-123", match(), photo(new Uint8Array(10_485_761))), /10 MB/);
  assert.ok(cache.get("espn-123", preview.id));
});
