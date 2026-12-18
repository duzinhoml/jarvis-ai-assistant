import test from "node:test";
import assert from "node:assert/strict";
import { probeInstagramAccess } from "../instagram/accessProbe.js";
import type { VerifiedCelticsGame } from "../celtics/types.js";

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const syntheticGame: VerifiedCelticsGame = {
  provider: "espn", gameId: "123", status: "final", startsAt: "2026-12-17T00:30:00.000Z", overtimePeriods: 0,
  homeTeam: { id: "2", displayName: "Boston Celtics", abbreviation: "BOS", score: 115 },
  awayTeam: { id: "17", displayName: "Brooklyn Nets", abbreviation: "BKN", score: 105 },
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-17T03:30:00.000Z",
};

test("game candidate diagnostic uses real matching rules but reports only public post metadata", async () => {
  let calls = 0;
  const fetcher = (async () => ++calls === 1
    ? reply({ data: [{ id: "999123", username: "celticshustle" }] })
    : reply({ business_discovery: { username: "celtics", media: { data: [
      { id: "10", media_type: "IMAGE", caption: "Synthetic Nets caption", timestamp: "2026-12-17T03:00:00Z",
        permalink: "https://www.instagram.com/p/GAME/", media_url: "https://example.fbcdn.net/one.jpg?private=synthetic" },
      { id: "11", media_type: "IMAGE", caption: "Other day", timestamp: "2026-12-18T03:00:00Z",
        permalink: "https://www.instagram.com/p/OTHER/", media_url: "https://example.fbcdn.net/two.jpg" },
    ] } } })) as typeof fetch;
  const result = await probeInstagramAccess("synthetic-only", fetcher, "candidates", syntheticGame);
  assert.ok("matchedPhotoCount" in result);
  assert.equal(result.candidateCount, 2);
  assert.equal(result.matchedPhotoCount, 1);
  assert.equal(result.opponentMentionedCount, 1);
  assert.deepEqual(result.posts, [{ postLink: "https://www.instagram.com/p/GAME/",
    timestamp: "2026-12-17T03:00:00.000Z", photoCount: 1, opponentMentioned: true }]);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-only|fbcdn|999123|private|Synthetic Nets caption/);
});

test("game candidate diagnostic rejects an invalid game before any API call", async () => {
  let calls = 0;
  const fetcher = (async () => { calls++; return reply({}); }) as typeof fetch;
  const result = await probeInstagramAccess("synthetic-only", fetcher, "candidates",
    { ...syntheticGame, status: "live" } as unknown as VerifiedCelticsGame);
  assert.deepEqual(result, { status: "invalid_game", stage: "game_lookup" });
  assert.equal(calls, 0);
});

test("candidate probe uses the strict source parser and summarizes photos without CDN URLs, captions, or account IDs", async () => {
  let calls = 0;
  const fetcher = (async () => ++calls === 1
    ? reply({ data: [{ id: "999123", username: "celticshustle" }] })
    : reply({ business_discovery: { username: "celtics", media: { data: [{
      id: "100", media_type: "CAROUSEL_ALBUM", caption: "Synthetic caption not for logging",
      permalink: "https://www.instagram.com/p/EXAMPLE/?tracking=private",
      timestamp: "2026-12-17T17:46:50Z", children: { data: [
        { id: "101", media_type: "IMAGE", media_url: "https://example.fbcdn.net/one.jpg?signature=private" },
        { id: "102", media_type: "IMAGE", media_url: "https://example.cdninstagram.com/two.jpg" },
        { id: "103", media_type: "VIDEO", media_url: "https://example.fbcdn.net/video.mp4" },
      ] },
    }] } } })) as typeof fetch;
  const result = await probeInstagramAccess("synthetic-only", fetcher, "candidates");
  assert.deepEqual(result, { status: "available", target: "celtics", candidateCount: 2, postCount: 1,
    posts: [{ postLink: "https://www.instagram.com/p/EXAMPLE/", timestamp: "2026-12-17T17:46:50.000Z",
      captionLength: "Synthetic caption not for logging".length, photoCount: 2 }] });
  assert.doesNotMatch(JSON.stringify(result), /synthetic-only|999123|fbcdn|cdninstagram|private|not for logging/);
});

test("candidate probe distinguishes valid empty photo results from failed candidate lookup", async () => {
  for (const failed of [false, true]) {
    let calls = 0;
    const fetcher = (async () => ++calls === 1
      ? reply({ data: [{ id: "123", username: "celticshustle" }] })
      : failed ? reply({ error: { code: 10, message: "private error" } }, 403)
        : reply({ business_discovery: { username: "celtics", media: { data: [] } } })) as typeof fetch;
    const result = await probeInstagramAccess("synthetic-only", fetcher, "candidates");
    assert.deepEqual(result, failed ? { status: "unavailable", stage: "candidate_lookup" }
      : { status: "available", target: "celtics", candidateCount: 0, postCount: 0, posts: [] });
  }
});

test("Instagram probe uses only GETs and reports media availability without raw URLs or private data", async () => {
  const calls: URL[] = [];
  const fetcher = (async (url: URL, options: RequestInit) => {
    calls.push(url);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer synthetic-only");
    if (calls.length === 1) return reply({ data: [{ id: "123", username: "celticshustle" }] });
    return reply({ business_discovery: { username: "celtics", media: { data: [
      { media_type: "IMAGE", timestamp: "2026-12-17T12:00:00Z", media_url: "private-cdn-url",
        permalink: "https://www.instagram.com/p/example/?tracking=private", caption: "Do not log this field" },
      { media_type: "CAROUSEL_ALBUM", children: { data: [
        { media_type: "IMAGE", media_url: "private-cdn-url" }, { media_type: "VIDEO", media_url: "private-video-url" },
      ] } },
    ] } } });
  }) as typeof fetch;
  const result = await probeInstagramAccess("synthetic-only", fetcher);
  assert.equal(result.status, "accessible");
  assert.ok("posts" in result);
  const first = result.posts[0];
  const second = result.posts[1];
  assert.ok(first && "stillImageAvailable" in first);
  assert.ok(second && "carouselPhotosAvailable" in second);
  assert.equal(first.stillImageAvailable, true);
  assert.equal(second.carouselPhotosAvailable, 1);
  assert.equal(result.posts[0]?.postLink, "https://www.instagram.com/p/example/");
  assert.equal(calls.length, 2);
  assert.ok(calls[0]!.pathname.endsWith("/me/assigned_instagram_accounts"));
  assert.doesNotMatch(JSON.stringify(result), /synthetic-only|private|Do not log/);
  for (const url of calls) assert.equal(url.searchParams.has("access_token"), false);
});

test("Instagram probe exposes only numeric error codes, never API error messages", async () => {
  const fetcher = (async () => reply({ error: { code: 190, error_subcode: 463,
    message: "synthetic-token-and-account-details", fbtrace_id: "private-trace" } }, 400)) as typeof fetch;
  assert.deepEqual(await probeInstagramAccess("synthetic-only", fetcher), {
    status: "unavailable", stage: "account_lookup", httpStatus: 400, errorCode: 190, errorSubcode: 463,
  });
});

test("Instagram probe stops if the expected account is not assigned", async () => {
  let calls = 0;
  const fetcher = (async () => { calls++; return reply({ data: [{ id: "123", username: "another-account" }] }); }) as typeof fetch;
  assert.deepEqual(await probeInstagramAccess("synthetic-only", fetcher), { status: "account_not_found", stage: "account_lookup" });
  assert.equal(calls, 1);
});

test("Instagram probe reports denied Business Discovery without claiming media access", async () => {
  let calls = 0;
  const fetcher = (async () => ++calls === 1
    ? reply({ data: [{ id: "123", username: "celticshustle" }] })
    : reply({ error: { code: 10, message: "private error details" } }, 403)) as typeof fetch;
  assert.deepEqual(await probeInstagramAccess("synthetic-only", fetcher), {
    status: "unavailable", stage: "business_discovery", httpStatus: 403, errorCode: 10,
  });
});
