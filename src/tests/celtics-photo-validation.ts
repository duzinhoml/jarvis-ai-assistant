import test from "node:test";
import assert from "node:assert/strict";
import { parseInstagramImagePost, parseInstagramCarouselPost, parseInstagramPhotoPosts, parseInstagramPhotoResponse } from "../celtics/photoValidation.js";

const post = () => ({
  id: "18000000000000001", media_type: "IMAGE",
  media_url: "https://scontent.example.cdninstagram.com/photo.jpg?example=keep#fragment",
  permalink: "https://www.instagram.com/p/EXAMPLE_123/?tracking=drop#fragment",
  timestamp: "2026-12-17T17:46:50+0000", caption: "Synthetic caption",
});

test("response parser accepts only the expected account and distinguishes empty media from malformed responses", () => {
  const valid = { business_discovery: { username: "celtics", media: { data: [post()] } } };
  assert.equal(parseInstagramPhotoResponse(valid)?.length, 1);
  assert.deepEqual(parseInstagramPhotoResponse({ business_discovery: { username: "CELTICS", media: { data: [] } } }), []);
  for (const value of [null, [], {}, { error: { code: 10 } },
    { business_discovery: true }, { business_discovery: { username: "another-account", media: { data: [post()] } } },
    { business_discovery: { username: "celtics", media: { data: {} } } }]) {
    assert.equal(parseInstagramPhotoResponse(value), null);
  }
});

test("combined parser processes posts after a carousel and deduplicates image IDs", () => {
  const first = post();
  const carousel = { ...post(), id: "500", media_type: "CAROUSEL_ALBUM", children: { data: [
    { id: "21", media_type: "IMAGE", media_url: "https://example.fbcdn.net/one.jpg" },
    { id: first.id, media_type: "IMAGE", media_url: first.media_url },
  ] } };
  const later = { ...post(), id: "99" };
  const input = [first, carousel, { media_type: "VIDEO" }, later, later];
  const before = structuredClone(input);
  const candidates = parseInstagramPhotoPosts(input);
  assert.deepEqual(candidates.map(photo => photo.id), [first.id, "21", "99"]);
  assert.equal(candidates[1]?.postId, "500");
  assert.equal(candidates[2]?.postId, "99");
  assert.deepEqual(input, before);
});

test("combined parser skips invalid posts and enforces post and photo limits", () => {
  assert.deepEqual(parseInstagramPhotoPosts(null), []);
  assert.deepEqual(parseInstagramPhotoPosts([null, [], { media_type: "VIDEO" }, { ...post(), media_url: "bad" }]), []);
  const posts = Array.from({ length: 21 }, (_, index) => ({ ...post(), id: String(index + 100) }));
  assert.equal(parseInstagramPhotoPosts(posts).length, 20);
  const carousels = Array.from({ length: 3 }, (_, parent) => ({
    ...post(), id: String(parent + 1000), media_type: "CAROUSEL_ALBUM", children: { data:
      Array.from({ length: 20 }, (_, index) => ({ id: String(parent * 20 + index + 100),
        media_type: "IMAGE", media_url: "https://example.fbcdn.net/photo.jpg" })),
    },
  }));
  const candidates = parseInstagramPhotoPosts(carousels);
  assert.equal(candidates.length, 40);
  assert.equal(candidates.at(-1)?.postId, "1001");
});

test("standalone photo parser normalizes metadata and preserves the image query without mutating input", () => {
  const input = Object.freeze(post());
  const result = parseInstagramImagePost(input);
  assert.deepEqual(result, {
    id: input.id, postId: input.id,
    imageUrl: "https://scontent.example.cdninstagram.com/photo.jpg?example=keep",
    sourceUrl: "https://www.instagram.com/p/EXAMPLE_123/",
    postedAt: "2026-12-17T17:46:50.000Z", caption: input.caption,
  });
  assert.equal(input.media_url.endsWith("#fragment"), true);
});

test("photo parser rejects malformed posts and handles an absent caption", () => {
  for (const value of [null, [], "IMAGE", { ...post(), id: 123 }, { ...post(), id: "12x" },
    { ...post(), media_type: "VIDEO" }, { ...post(), timestamp: "not a date" },
    { ...post(), caption: null }, { ...post(), caption: 123 }, { ...post(), caption: "x".repeat(10_001) }]) {
    assert.equal(parseInstagramImagePost(value), null);
  }
  const { caption, ...withoutCaption } = post();
  assert.equal(parseInstagramImagePost(withoutCaption)?.caption, "");
});

test("photo parser enforces source-post and media host boundaries", () => {
  for (const permalink of ["http://www.instagram.com/p/EXAMPLE/", "https://instagram.com.evil.example/p/EXAMPLE/",
    "https://name:pass@www.instagram.com/p/EXAMPLE/", "https://www.instagram.com:444/p/EXAMPLE/",
    "https://www.instagram.com/reel/EXAMPLE/", "not a URL"]) {
    assert.equal(parseInstagramImagePost({ ...post(), permalink }), null);
  }
  for (const media_url of ["http://cdninstagram.com/photo.jpg", "https://evilcdninstagram.com/photo.jpg",
    "https://cdninstagram.com.evil.example/photo.jpg", "https://127.0.0.1/photo.jpg",
    "https://name:pass@fbcdn.net/photo.jpg", "https://fbcdn.net:444/photo.jpg", "data:image/png,example"]) {
    assert.equal(parseInstagramImagePost({ ...post(), media_url }), null);
  }
  for (const host of ["cdninstagram.com", "scontent.example.cdninstagram.com", "fbcdn.net", "scontent.example.fbcdn.net"]) {
    assert.ok(parseInstagramImagePost({ ...post(), media_url: `https://${host}/photo.jpg` }));
  }
});

test("carousel photos inherit parent metadata while video and malformed children are skipped", () => {
  const parent = { ...post(), media_type: "CAROUSEL_ALBUM", children: { data: [
    { id: "21", media_type: "IMAGE", media_url: "https://example.fbcdn.net/one.jpg" },
    { id: "22", media_type: "VIDEO", media_url: "https://example.fbcdn.net/video.mp4" },
    null, { id: "23", media_type: "IMAGE", media_url: "https://untrusted.example/photo.jpg" },
    { id: "24", media_type: "IMAGE", media_url: "https://example.fbcdn.net/two.jpg" },
  ] } };
  const before = structuredClone(parent);
  const candidates = parseInstagramCarouselPost(parent);
  assert.deepEqual(candidates.map(value => value.id), ["21", "24"]);
  for (const candidate of candidates) {
    assert.equal(candidate.postId, parent.id);
    assert.equal(candidate.caption, parent.caption);
    assert.equal(candidate.postedAt, "2026-12-17T17:46:50.000Z");
    assert.equal(candidate.sourceUrl, "https://www.instagram.com/p/EXAMPLE_123/");
  }
  assert.deepEqual(parent, before);
});

test("carousel parser rejects invalid parents and bounds processing to twenty entries", () => {
  for (const input of [null, post(), { ...post(), media_type: "CAROUSEL_ALBUM" },
    { ...post(), media_type: "CAROUSEL_ALBUM", children: { data: {} } }]) {
    assert.deepEqual(parseInstagramCarouselPost(input), []);
  }
  const input = { ...post(), media_type: "CAROUSEL_ALBUM", children: { data: Array.from({ length: 21 }, (_, index) => ({
    id: String(index + 100), media_type: "IMAGE", media_url: `https://example.fbcdn.net/${index}.jpg`,
  })) } };
  assert.equal(parseInstagramCarouselPost(input).length, 20);
  assert.deepEqual(parseInstagramCarouselPost({ ...input, timestamp: "bad" }), []);
});
