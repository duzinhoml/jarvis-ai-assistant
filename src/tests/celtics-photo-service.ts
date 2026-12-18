import test from "node:test";
import assert from "node:assert/strict";
import { createCelticsPhotoService } from "../celtics/photoService.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";
import type { CelticsPhotoCandidate } from "../celtics/photoTypes.js";

const draft: CelticsFinalScoreDraft = {
  id: "espn-123", caption: "Synthetic saved caption", createdAt: "2026-12-17T04:00:00.000Z",
  game: {
    provider: "espn", gameId: "123", status: "final", startsAt: "2026-12-17T00:30:00.000Z", overtimePeriods: 0,
    homeTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
    awayTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
    sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-17T03:30:00.000Z",
  },
};
const photo: CelticsPhotoCandidate = {
  id: "456", postId: "456", imageUrl: "https://example.fbcdn.net/photo.jpg",
  sourceUrl: "https://www.instagram.com/p/EXAMPLE/", postedAt: "2026-12-17T02:00:00.000Z", caption: "Nets",
};

test("photo service uses the selected draft, forwards cancellation, and returns game-specific matches", async () => {
  const controller = new AbortController();
  const service = createCelticsPhotoService({
    getDraft: async id => { assert.equal(id, draft.id); return draft; },
    fetchPhotos: async signal => {
      assert.equal(signal, controller.signal);
      return { status: "available", photos: [photo, { ...photo, id: "789", postedAt: "2026-12-18T02:00:00.000Z" }] };
    },
  });
  assert.deepEqual(await service.findForDraft(draft.id, controller.signal), {
    status: "available", matches: [{ photo, gameId: "123", opponentMentioned: true }],
  });
});

test("photo service does not fetch when the saved draft is missing", async () => {
  let calls = 0;
  const service = createCelticsPhotoService({ getDraft: async () => undefined,
    fetchPhotos: async () => { calls++; return { status: "available", photos: [] }; } });
  assert.deepEqual(await service.findForDraft("espn-999"), { status: "not_found" });
  assert.equal(calls, 0);
});

test("photo service distinguishes source failure from successful lookups without matches", async () => {
  const unavailable = createCelticsPhotoService({ getDraft: async () => draft,
    fetchPhotos: async () => ({ status: "unavailable" }) });
  assert.deepEqual(await unavailable.findForDraft(draft.id), { status: "unavailable" });
  for (const photos of [[], [{ ...photo, postedAt: "2026-12-18T02:00:00.000Z" }]]) {
    const available = createCelticsPhotoService({ getDraft: async () => draft,
      fetchPhotos: async () => ({ status: "available", photos }) });
    assert.deepEqual(await available.findForDraft(draft.id), { status: "available", matches: [] });
  }
});

test("photo service respects cancellation before lookup, after lookup, and after source completion", async () => {
  let lookups = 0;
  let fetches = 0;
  const controller = new AbortController();
  const service = createCelticsPhotoService({
    getDraft: async () => { lookups++; controller.abort(); return draft; },
    fetchPhotos: async () => { fetches++; return { status: "available", photos: [photo] }; },
  });
  await assert.rejects(service.findForDraft(draft.id, AbortSignal.abort()), { name: "AbortError" });
  assert.equal(lookups, 0);
  await assert.rejects(service.findForDraft(draft.id, controller.signal), { name: "AbortError" });
  assert.equal(fetches, 0);
  const duringFetch = new AbortController();
  const late = createCelticsPhotoService({ getDraft: async () => draft,
    fetchPhotos: async () => { duringFetch.abort(); return { status: "available", photos: [photo] }; } });
  await assert.rejects(late.findForDraft(draft.id, duringFetch.signal), { name: "AbortError" });
});

test("photo service propagates unexpected dependency failures instead of returning an empty success", async () => {
  const failure = new Error("Synthetic source failure");
  const service = createCelticsPhotoService({ getDraft: async () => draft, fetchPhotos: async () => { throw failure; } });
  await assert.rejects(service.findForDraft(draft.id), error => error === failure);
});
