import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PNG } from "pngjs";
import {
  getCelticsPostImageHash,
  isPngSignature,
  readPngDimensions,
  validateCelticsPostImage,
} from "../celtics/reviewImage.js";

const validPng = PNG.sync.write(new PNG({ width: 1080, height: 1350 }));

test("post image accepts a complete 1080 × 1350 PNG without changing its bytes", () => {
  const before = Buffer.from(validPng);
  assert.equal(isPngSignature(validPng), true);
  assert.deepEqual(readPngDimensions(validPng), { width: 1080, height: 1350 });
  assert.doesNotThrow(() => validateCelticsPostImage(validPng));
  assert.deepEqual(validPng, before);
});

test("PNG header readers reject missing signatures, wrong chunks, and zero dimensions", () => {
  for (const bytes of [new Uint8Array(), validPng.subarray(0, 7), new Uint8Array(33)]) {
    assert.equal(isPngSignature(bytes), false);
    assert.equal(readPngDimensions(bytes), null);
  }
  for (const offset of [11, 12, 16, 20]) {
    const invalid = Buffer.from(validPng);
    if (offset === 11 || offset === 12) invalid[offset] = invalid[offset]! ^ 1;
    else invalid.writeUInt32BE(0, offset);
    assert.equal(readPngDimensions(invalid), null);
  }
});

test("PNG dimensions respect a Uint8Array view's offset and length", () => {
  const container = new Uint8Array(validPng.length + 19);
  container.set(validPng, 11);
  const view = container.subarray(11, 11 + validPng.length);
  assert.deepEqual(readPngDimensions(view), { width: 1080, height: 1350 });
  assert.doesNotThrow(() => validateCelticsPostImage(view));
});

test("post image rejects empty, oversized, and wrong-sized inputs", () => {
  assert.throws(() => validateCelticsPostImage(new Uint8Array()), /no larger than 10 MB/);
  assert.throws(() => validateCelticsPostImage(new Uint8Array(10_485_761)), /no larger than 10 MB/);
  const wrongSize = PNG.sync.write(new PNG({ width: 10, height: 10 }));
  assert.throws(() => validateCelticsPostImage(wrongSize), /1080 × 1350/);
});

test("a valid-looking header alone is not a complete post image", () => {
  const header = validPng.subarray(0, 33);
  assert.deepEqual(readPngDimensions(header), { width: 1080, height: 1350 });
  assert.throws(() => validateCelticsPostImage(header), /damaged or incomplete/);
});

test("post image rejects damaged checksums and truncated image data", () => {
  const damaged = Buffer.from(validPng);
  damaged[32] = damaged[32]! ^ 1; // Corrupt the IHDR checksum without changing dimensions.
  assert.throws(() => validateCelticsPostImage(damaged), /damaged or incomplete/);
  assert.throws(() => validateCelticsPostImage(validPng.subarray(0, validPng.length - 20)), /damaged or incomplete/);
});

test("post image hash identifies exact bytes, including sliced input", () => {
  const hash = getCelticsPostImageHash(validPng);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, createHash("sha256").update(validPng).digest("hex"));
  assert.equal(hash, getCelticsPostImageHash(Buffer.from(validPng)));
  const changed = Buffer.from(validPng);
  changed[32] = changed[32]! ^ 1;
  assert.notEqual(hash, getCelticsPostImageHash(changed));
  const container = Buffer.concat([Buffer.from([1, 2]), validPng, Buffer.from([3])]);
  assert.equal(hash, getCelticsPostImageHash(container.subarray(2, 2 + validPng.length)));
});
