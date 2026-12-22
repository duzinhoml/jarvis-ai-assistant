import test from "node:test";
import assert from "node:assert/strict";
import { fetchInstagramPhotoCandidates, findInstagramAccountId, createInstagramPhotoSource } from "../instagram/photoSource.js";

const valid = () => ({ business_discovery: { username: "celtics", media: { data: [{
  id: "456", media_type: "IMAGE", caption: "Synthetic game photo",
  media_url: "https://example.cdninstagram.com/photo.jpg?example=keep",
  permalink: "https://www.instagram.com/p/EXAMPLE/", timestamp: "2026-12-17T12:00:00Z",
}] } } });

test("source factory keeps a successful account ID private and reuses it while refreshing photo data", async () => {
  let lookups = 0;
  let photoRequests = 0;
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/assigned_instagram_accounts")) {
      lookups++;
      return new Response(JSON.stringify({ data: [{ id: "123", username: "celticshustle" }] }));
    }
    photoRequests++;
    assert.equal(url.pathname, "/v27.0/123");
    return new Response(JSON.stringify(valid()));
  };
  const source = createInstagramPhotoSource("synthetic-only", fetcher);
  assert.deepEqual(Object.keys(source), ["fetchPhotos", "fetchPhotosInWindow"]);
  assert.equal((await source.fetchPhotos()).status, "available");
  assert.equal((await source.fetchPhotos()).status, "available");
  assert.equal(lookups, 1);
  assert.equal(photoRequests, 2);
});

test("source factory retries failed account lookup instead of caching its failure", async () => {
  let lookups = 0;
  const fetcher: typeof fetch = async input => {
    if (new URL(String(input)).pathname.endsWith("/assigned_instagram_accounts")) {
      lookups++;
      return new Response(JSON.stringify({ data: lookups === 1 ? [] : [{ id: "123", username: "celticshustle" }] }));
    }
    return new Response(JSON.stringify(valid()));
  };
  const source = createInstagramPhotoSource("synthetic-only", fetcher);
  assert.deepEqual(await source.fetchPhotos(), { status: "unavailable" });
  assert.equal((await source.fetchPhotos()).status, "available");
  assert.equal(lookups, 2);
});

test("source factory does not request without configuration or when pre-cancelled", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return new Response("{}"); };
  for (const token of [undefined, "", " "]) {
    assert.deepEqual(await createInstagramPhotoSource(token, fetcher).fetchPhotos(), { status: "unavailable" });
  }
  await assert.rejects(createInstagramPhotoSource("synthetic-only", fetcher).fetchPhotos(AbortSignal.abort()), { name: "AbortError" });
  assert.equal(calls, 0);
});

test("source factory does not retain an ID obtained after cancellation", async () => {
  const controller = new AbortController();
  let lookups = 0;
  const fetcher: typeof fetch = async input => {
    if (new URL(String(input)).pathname.endsWith("/assigned_instagram_accounts")) {
      lookups++;
      if (lookups === 1) controller.abort();
      return new Response(JSON.stringify({ data: [{ id: "123", username: "celticshustle" }] }));
    }
    return new Response(JSON.stringify(valid()));
  };
  const source = createInstagramPhotoSource("synthetic-only", fetcher);
  await assert.rejects(source.fetchPhotos(controller.signal), { name: "AbortError" });
  assert.equal((await source.fetchPhotos()).status, "available");
  assert.equal(lookups, 2);
});

test("account lookup selects only celticshustle and preserves long IDs as strings", async () => {
  const fetcher: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/v27.0/me/assigned_instagram_accounts");
    assert.equal(url.searchParams.get("fields"), "id,username");
    assert.equal(url.searchParams.has("access_token"), false);
    assert.equal(options?.method, "GET");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer synthetic-only");
    return new Response(JSON.stringify({ data: [null, { id: "123", username: "another-account" },
      { id: "not-an-id", username: "celticshustle" }, { id: "18000000000000001", username: "CelticsHustle" }] }));
  };
  assert.equal(await findInstagramAccountId("synthetic-only", undefined, fetcher), "18000000000000001");
});

test("account lookup returns null for malformed or missing account records", async () => {
  for (const body of ["not JSON", "null", "[]", "{}", JSON.stringify({ data: {} }),
    JSON.stringify({ data: [{ id: 123, username: "celticshustle" }] }),
    JSON.stringify({ data: [{ id: "123", username: "another-account" }] })]) {
    assert.equal(await findInstagramAccountId("synthetic-only", undefined, async () => new Response(body)), null);
  }
});

test("account lookup rejects blank configuration, cancels HTTP error bodies and hides network errors", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => { calls++; return new Response("{}"); };
  assert.equal(await findInstagramAccountId(" ", undefined, fetcher), null);
  assert.equal(calls, 0);
  let cancelled = false;
  assert.equal(await findInstagramAccountId("synthetic-only", undefined, async () => new Response(
    new ReadableStream({ cancel() { cancelled = true; } }), { status: 403 })), null);
  assert.equal(cancelled, true);
  assert.equal(await findInstagramAccountId("synthetic-only", undefined, async () => {
    throw new Error("Synthetic private error");
  }), null);
});

test("account lookup preserves cancellation before fetch and during JSON parsing", async () => {
  let calls = 0;
  await assert.rejects(findInstagramAccountId("synthetic-only", AbortSignal.abort(), async () => {
    calls++; return new Response("{}");
  }), { name: "AbortError" });
  assert.equal(calls, 0);
  const controller = new AbortController();
  const fetcher: typeof fetch = async () => {
    const response = new Response();
    response.json = async () => { controller.abort(); return { data: [{ id: "123", username: "celticshustle" }] }; };
    return response;
  };
  await assert.rejects(findInstagramAccountId("synthetic-only", controller.signal, fetcher), { name: "AbortError" });
});

test("photo source sends a bounded read-only query and returns validated candidates", async () => {
  const fetcher = (async (input: URL, options: RequestInit) => {
    assert.equal(input.origin, "https://graph.facebook.com");
    assert.equal(input.pathname, "/v27.0/123");
    assert.equal(input.searchParams.has("access_token"), false);
    assert.match(input.searchParams.get("fields")!, /media\.limit\(20\)/);
    assert.match(input.searchParams.get("fields")!, /children\.limit\(20\)\{id,media_type,media_url\}/);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer synthetic-only");
    assert.ok(options.signal);
    return new Response(JSON.stringify(valid()));
  }) as typeof fetch;
  const result = await fetchInstagramPhotoCandidates("123", "synthetic-only", undefined, fetcher);
  assert.equal(result.status, "available");
  assert.ok("photos" in result);
  assert.equal(result.photos[0]?.id, "456");
});

test("photo source distinguishes valid empty media from a malformed or wrong-account response", async () => {
  const empty = { business_discovery: { username: "celtics", media: { data: [] } } };
  assert.deepEqual(await fetchInstagramPhotoCandidates("123", "synthetic-only", undefined,
    (async () => new Response(JSON.stringify(empty))) as typeof fetch), { status: "available", photos: [] });
  for (const body of ["not JSON", "null", JSON.stringify({ business_discovery: { username: "another-account", media: { data: [] } } })]) {
    assert.deepEqual(await fetchInstagramPhotoCandidates("123", "synthetic-only", undefined,
      (async () => new Response(body)) as typeof fetch), { status: "unavailable" });
  }
});

test("photo source does not send requests for invalid IDs or blank configuration", async () => {
  const fetcher = (async () => { throw new Error("This fetch must not run"); }) as typeof fetch;
  for (const [id, token] of [["../me", "synthetic-only"], ["123", " "]]) {
    assert.deepEqual(await fetchInstagramPhotoCandidates(id!, token!, undefined, fetcher), { status: "unavailable" });
  }
});

test("photo source cancels HTTP error bodies and hides upstream errors", async () => {
  let cancelled = false;
  const fetcher: typeof fetch = async () => new Response(new ReadableStream({
    cancel() { cancelled = true; },
  }), { status: 403 });
  assert.deepEqual(await fetchInstagramPhotoCandidates("123", "synthetic-only", undefined, fetcher), { status: "unavailable" });
  assert.equal(cancelled, true);
  assert.deepEqual(await fetchInstagramPhotoCandidates("123", "synthetic-only", undefined,
    (async () => { throw new Error("Synthetic private request details"); }) as typeof fetch), { status: "unavailable" });
});

test("photo source preserves cancellation before fetch and during response parsing", async () => {
  let calls = 0;
  const fetcher = (async () => { calls++; return new Response(JSON.stringify(valid())); }) as typeof fetch;
  await assert.rejects(fetchInstagramPhotoCandidates("123", "synthetic-only", AbortSignal.abort(), fetcher), { name: "AbortError" });
  assert.equal(calls, 0);
  const controller = new AbortController();
  const aborting: typeof fetch = async () => {
    const response = new Response();
    response.json = async () => { controller.abort(); return valid(); };
    return response;
  };
  await assert.rejects(fetchInstagramPhotoCandidates("123", "synthetic-only", controller.signal, aborting), { name: "AbortError" });
});
