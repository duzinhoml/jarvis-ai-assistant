import test from "node:test";
import assert from "node:assert/strict";
import { createCelticsPhotoPreviewService } from "../celtics/photoPreviewService.js";
import { createCelticsPhotoPreviewCache } from "../celtics/photoPreviewCache.js";
import type { CelticsPhotoMatch, CelticsDecodedPhoto } from "../celtics/photoTypes.js";

const match: CelticsPhotoMatch = {
  gameId: "123", opponentMentioned: true, photo: { id: "456", postId: "450",
    imageUrl: "https://example.fbcdn.net/photo.jpg?private=synthetic", sourceUrl: "https://www.instagram.com/p/EXAMPLE/",
    postedAt: "2026-12-17T02:00:00.000Z", caption: "Synthetic caption" },
};
const decoded: CelticsDecodedPhoto = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/png", width: 2, height: 3 };

test("preview service downloads only the selected game candidate, decodes, then caches public metadata", async () => {
  const cache = createCelticsPhotoPreviewCache();
  const controller = new AbortController();
  const order: string[] = [];
  const service = createCelticsPhotoPreviewService({ cache,
    lookup: { findForDraft: async (id, signal) => {
      order.push("lookup"); assert.equal(id, "espn-123"); assert.equal(signal, controller.signal);
      return { status: "available", matches: [{ ...match, photo: { ...match.photo, id: "999" } }, match] };
    } },
    download: async (url, signal) => {
      order.push("download"); assert.equal(url, match.photo.imageUrl); assert.equal(signal, controller.signal);
      return { status: "available", bytes: new Uint8Array([255, 216, 255]), contentType: "image/jpeg" };
    },
    decode: async (bytes, signal) => {
      order.push("decode"); assert.deepEqual(bytes, new Uint8Array([255, 216, 255])); assert.equal(signal, controller.signal);
      return decoded;
    },
  });
  const result = await service.prepareForDraft("espn-123", "456", controller.signal);
  assert.equal(result.status, "available"); assert.ok("preview" in result);
  assert.deepEqual(order, ["lookup", "download", "decode"]);
  assert.equal(result.preview.draftId, "espn-123");
  assert.deepEqual(cache.get("espn-123", result.preview.id)?.photo.bytes, decoded.bytes);
  assert.doesNotMatch(JSON.stringify(result), /imageUrl|private|bytes/);
});

test("preview service rejects malformed IDs, missing drafts and unmatched photo IDs without downloading", async () => {
  let lookups = 0;
  let downloads = 0;
  const cache = createCelticsPhotoPreviewCache();
  const service = createCelticsPhotoPreviewService({ cache,
    lookup: { findForDraft: async id => { lookups++; return id === "espn-999"
      ? { status: "not_found" } : { status: "available", matches: [match] }; } },
    download: async () => { downloads++; return { status: "unavailable" }; },
    decode: async () => decoded,
  });
  for (const [draftId, photoId] of [["bad", "456"], ["espn-123", "https://untrusted.example"], ["espn-999", "456"], ["espn-123", "789"]]) {
    assert.deepEqual(await service.prepareForDraft(draftId!, photoId!), { status: "not_found" });
  }
  assert.equal(lookups, 2);
  assert.equal(downloads, 0);
  assert.deepEqual(cache.list("espn-123"), []);
});

test("preview service leaves cache unchanged on source, download, decode or game-binding failure", async () => {
  for (const failure of ["source", "download", "decode", "game"]) {
    const cache = createCelticsPhotoPreviewCache();
    const original = cache.add("espn-123", match, decoded);
    const service = createCelticsPhotoPreviewService({ cache,
      lookup: { findForDraft: async () => failure === "source" ? { status: "unavailable" }
        : { status: "available", matches: [failure === "game" ? { ...match, gameId: "999" } : match] } },
      download: async () => failure === "download" ? { status: "unavailable" }
        : { status: "available", bytes: decoded.bytes, contentType: "image/png" },
      decode: async () => { if (failure === "decode") throw new Error("Synthetic decoder failure"); return decoded; },
    });
    assert.deepEqual(await service.prepareForDraft("espn-123", "456"), { status: "unavailable" });
    assert.deepEqual(cache.list("espn-123"), [original]);
  }
});

test("preview service honours cancellation at every async boundary before cache insertion", async () => {
  for (const phase of ["before", "lookup", "download", "decode"]) {
    const controller = new AbortController();
    const cache = createCelticsPhotoPreviewCache();
    const service = createCelticsPhotoPreviewService({ cache,
      lookup: { findForDraft: async () => { if (phase === "lookup") controller.abort(); return { status: "available", matches: [match] }; } },
      download: async () => { if (phase === "download") controller.abort(); return { status: "available", bytes: decoded.bytes, contentType: "image/png" }; },
      decode: async () => { if (phase === "decode") controller.abort(); return decoded; },
    });
    if (phase === "before") controller.abort();
    await assert.rejects(service.prepareForDraft("espn-123", "456", controller.signal), { name: "AbortError" });
    assert.deepEqual(cache.list("espn-123"), []);
  }
});
