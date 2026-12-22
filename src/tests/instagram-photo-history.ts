import test from "node:test";
import assert from "node:assert/strict";
import { fetchInstagramPhotoHistory } from "../instagram/photoHistory.js";
import { createInstagramPhotoSource } from "../instagram/photoSource.js";
const window = {
  startsAt: "2026-10-01T00:00:00.000Z",
  endsAt: "2026-10-01T08:00:00.000Z",
};
const post = (id: string, date: string, type = "IMAGE") => ({
  id,
  media_type: type,
  timestamp: date,
  caption: "Game photos",
  media_url: "https://example.cdninstagram.com/photo.jpg",
  permalink: `https://www.instagram.com/p/Post${id}/`,
});
const page = (data: unknown[], after?: string) => ({
  business_discovery: {
    username: "celtics",
    media: {
      data,
      ...(after === undefined
        ? {}
        : {
            paging: {
              cursors: { after },
              next: "https://untrusted.example/do-not-follow",
            },
          }),
    },
  },
});
test("historical paging bypasses recent unrelated posts and rebuilds only the nested fixed-host query", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://graph.facebook.com");
    assert.equal(url.pathname, "/v27.0/123");
    assert.equal(url.searchParams.has("access_token"), false);
    assert.equal(
      new Headers(options?.headers).get("Authorization"),
      "Bearer synthetic-only",
    );
    assert.equal(options?.redirect, "error");
    calls++;
    const fields = url.searchParams.get("fields")!;
    if (calls === 1) {
      assert.ok(!fields.includes(".after("));
      return Response.json(
        page([post("1", "2026-12-01T01:00:00Z")], "cursor_1"),
      );
    }
    assert.ok(fields.includes("media.limit(100).after(cursor_1)"));
    return Response.json(
      page(
        [post("2", "2026-10-01T04:00:00Z"), post("3", "2026-09-30T23:00:00Z")],
        "cursor_2",
      ),
    );
  };
  const result = await fetchInstagramPhotoHistory(
    "123",
    "synthetic-only",
    window,
    undefined,
    fetcher,
  );
  assert.equal(result.status, "available");
  if (result.status === "available")
    assert.deepEqual(
      result.photos.map((p) => p.id),
      ["2"],
    );
  assert.equal(calls, 2);
});
test("history reads the whole bounded page rather than just its first twenty posts", async () => {
  const data = Array.from({ length: 60 }, (_, i) =>
    post(String(i + 1), "2026-10-01T04:00:00Z", i < 25 ? "VIDEO" : "IMAGE"),
  );
  const result = await fetchInstagramPhotoHistory(
    "123",
    "synthetic-only",
    window,
    undefined,
    async () => Response.json(page(data)),
  );
  assert.equal(result.status, "available");
  if (result.status === "available") {
    assert.equal(result.photos.length, 35);
    assert.equal(result.photos[0]?.id, "26");
  }
});
test("game-day photos without opponent captions and carousel stills remain eligible", async () => {
  const album = {
    ...post("10", "2026-10-01T05:00:00Z", "CAROUSEL_ALBUM"),
    children: {
      data: [
        {
          id: "11",
          media_type: "IMAGE",
          media_url: "https://example.fbcdn.net/a.jpg",
        },
        { id: "12", media_type: "VIDEO" },
      ],
    },
  };
  const result = await fetchInstagramPhotoHistory(
    "123",
    "synthetic-only",
    window,
    undefined,
    async () => Response.json(page([album])),
  );
  assert.equal(result.status, "available");
  if (result.status === "available")
    assert.deepEqual(
      result.photos.map((p) => p.id),
      ["11"],
    );
});
for (const [name, value] of Object.entries({
  "wrong account": {
    business_discovery: { username: "other", media: { data: [] } },
  },
  "invalid timestamp": page([{ ...post("1", "bad") }]),
  "out of order": page([
    post("1", "2026-09-01T00:00Z"),
    post("2", "2026-12-01T00:00Z"),
  ]),
  "query injection cursor": page(
    [post("1", "2026-12-01T00:00Z")],
    "bad){fields}",
  ),
  "oversized page": page(
    Array.from({ length: 101 }, () => post("1", "2026-12-01T00:00Z")),
  ),
}))
  test(`historical paging refuses ${name}`, async () => {
    assert.deepEqual(
      await fetchInstagramPhotoHistory(
        "123",
        "synthetic-only",
        window,
        undefined,
        async () => Response.json(value),
      ),
      { status: "unavailable" },
    );
  });
test("repeated cursors, archive cap and upstream errors never return recent substitutes", async () => {
  for (const mode of ["repeat", "cap", "http", "throw"]) {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      if (mode === "http") return new Response("", { status: 429 });
      if (mode === "throw") throw new Error("synthetic private detail");
      return Response.json(
        page(
          [post(String(calls), "2026-12-01T00:00Z")],
          mode === "repeat" ? "same" : `page${calls}`,
        ),
      );
    };
    assert.deepEqual(
      await fetchInstagramPhotoHistory(
        "123",
        "synthetic-only",
        window,
        undefined,
        fetcher,
      ),
      { status: "unavailable" },
    );
    assert.ok(calls <= 50);
  }
});
test("no history configuration, invalid windows and pre-cancelled requests do not fetch", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return Response.json(page([]));
  };
  for (const w of [
    { startsAt: "bad", endsAt: window.endsAt },
    { startsAt: window.endsAt, endsAt: window.startsAt },
    { startsAt: window.startsAt, endsAt: "2026-10-03T00:00:00Z" },
  ])
    assert.deepEqual(
      await fetchInstagramPhotoHistory(
        "123",
        "synthetic-only",
        w,
        undefined,
        fetcher,
      ),
      { status: "unavailable" },
    );
  await assert.rejects(
    fetchInstagramPhotoHistory(
      "123",
      "synthetic-only",
      window,
      AbortSignal.abort(),
      fetcher,
    ),
    { name: "AbortError" },
  );
  assert.equal(calls, 0);
});
test("historical source shares private account lookup, caches only its requested game window, and leaves recent fetch unchanged", async () => {
  let accounts = 0,
    requests = 0;
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("assigned_instagram_accounts")) {
      accounts++;
      return Response.json({
        data: [{ id: "123", username: "celticshustle" }],
      });
    }
    requests++;
    return Response.json(page([post("1", "2026-10-01T04:00Z")]));
  };
  const source = createInstagramPhotoSource("synthetic-only", fetcher);
  const first = await source.fetchPhotosInWindow(window);
  assert.equal(first.status, "available");
  if (first.status === "available") first.photos.length = 0;
  const cached = await source.fetchPhotosInWindow(window);
  if (cached.status === "available") assert.equal(cached.photos.length, 1);
  await source.fetchPhotos();
  assert.equal(accounts, 1);
  assert.equal(requests, 2);
});
