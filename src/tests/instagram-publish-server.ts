import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { IncomingHttpHeaders, RequestListener } from "node:http";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorkflowServer } from "../web/server.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
import { createPublishingService } from "../instagram/publishing/service.js";
async function harness() {
  const dir = await mkdtemp(join(tmpdir(), "publish-routes-")),
    origin = "http://127.0.0.1:3210";
  const draft = {
    id: "espn-123",
    caption: "Verified generated caption",
    revision: "a".repeat(64),
  };
  const reviews = createCelticsPostReviewService(
    join(dir, "reviews.json"),
    join(dir, "images"),
    async () => draft,
  );
  const png = await readFile(
    new URL("../web/preview-assets/demo-post.png", import.meta.url),
  );
  const imported = await reviews.importForReview(draft.id, png, null);
  assert.ok(imported.review);
  let revision = imported.review.revision;
  let published = 0,
    closing = false;
  const publisher = createPublishingService(join(dir, "publishing.json"), {
    reviews: { final: reviews, gameday: reviews },
    confirmGameday: async () => true,
    jpeg: async () => new Uint8Array([1]),
    host: {
      upload: async () => "https://image.example/post.jpg",
      remove: async () => {},
    },
    api: {
      account: async () => "111",
      create: async () => "222",
      status: async () => "FINISHED",
      publish: async () => {
        published++;
        return "333";
      },
      permalink: async () => null,
    },
    pollDelayMs: 1,
  });
  type D = NonNullable<Parameters<typeof createWorkflowServer>[5]>;
  type G = NonNullable<Parameters<typeof createWorkflowServer>[7]>;
  const server = createWorkflowServer(
    {} as never,
    origin,
    () => closing,
    "https://jarvis.example.ts.net",
    undefined,
    { reviews, service: { getById: async () => draft } } as unknown as D,
    undefined,
    {
      reviews,
      service: {
        getById: async () => draft,
        confirm: async () => ({ status: "current", draft }),
      },
    } as unknown as G,
    publisher,
  );
  const listener = server.listeners("request")[0] as RequestListener;
  const request = async (
    method: string,
    path: string,
    body?: unknown,
    headers: IncomingHttpHeaders = {},
  ) => {
    const incoming = Object.assign(new EventEmitter(), {
      method,
      url: path,
      resume() {},
      headers: {
        host: "127.0.0.1:3210",
        ...(method === "POST"
          ? { origin, "x-jarvis-request": "workflow" }
          : {}),
        ...headers,
      },
    });
    const response = {
      statusCode: 0,
      body: "",
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) {
        this.headers[k.toLowerCase()] = v;
      },
      end(s: string) {
        this.body = s;
      },
    };
    const pending = listener(incoming as never, response as never);
    if (body !== undefined)
      incoming.emit("data", Buffer.from(JSON.stringify(body)));
    incoming.emit("end");
    await pending;
    assert.equal(response.headers["cache-control"], "no-store");
    return { status: response.statusCode, data: JSON.parse(response.body) };
  };
  return {
    reviews,
    publisher,
    draft,
    revision,
    request,
    count: () => published,
    closing: () => {
      closing = true;
    },
    close: async () => {
      publisher.stop();
      await publisher.whenIdle();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
for (const part of ["", "gameday/"])
  test(`${part || "final/"} caption edits require revision and approval before explicit publishing`, async () => {
    const h = await harness();
    try {
      let r = await h.request(
        "POST",
        `/api/celtics/${part}reviews/espn-123/caption`,
        { caption: "My custom caption", expectedRevision: h.revision },
      );
      assert.equal(r.status, 200);
      assert.equal(r.data.review.status, "awaiting_review");
      assert.equal(h.count(), 0);
      const revision = r.data.review.revision;
      const base = `/api/celtics/${part}publishing/espn-123`;
      assert.equal(
        (
          await h.request("POST", base + "/start", {
            expectedRevision: revision,
            confirmation: "publish_to_celticshustle",
          })
        ).status,
        409,
      );
      r = await h.request(
        "POST",
        `/api/celtics/${part}reviews/espn-123/decision`,
        { status: "approved", expectedRevision: revision },
        part ? { "x-jarvis-game-revision": h.draft.revision } : {},
      );
      assert.equal(r.status, 200);
      assert.equal(h.count(), 0);
      assert.equal(
        (
          await h.request("POST", base + "/start", {
            expectedRevision: r.data.review.revision,
            confirmation: "publish_to_celticshustle",
          })
        ).status,
        202,
      );
      await h.publisher.whenIdle();
      assert.equal(
        (await h.request("GET", base)).data.publication.status,
        "published",
      );
      assert.equal(h.count(), 1);
    } finally {
      await h.close();
    }
  });
test("caption and publish routes inherit host, origin, marker and shutdown guards", async () => {
  const h = await harness();
  try {
    for (const header of [
      { host: "evil.example" },
      { origin: "https://evil.example" },
      { "x-jarvis-request": "" },
    ])
      for (const path of [
        "/api/celtics/reviews/espn-123/caption",
        "/api/celtics/publishing/espn-123/start",
      ])
        assert.equal(
          (
            await h.request(
              "POST",
              path,
              { caption: "Changed", expectedRevision: h.revision },
              header,
            )
          ).status,
          403,
        );
    h.closing();
    assert.equal(
      (await h.request("POST", "/api/celtics/publishing/espn-123/start", {}))
        .status,
      503,
    );
    assert.equal(h.count(), 0);
  } finally {
    await h.close();
  }
});
test("publishing requires exact explicit confirmation and current saved revision", async () => {
  const h = await harness();
  try {
    for (const body of [
      {},
      { expectedRevision: h.revision },
      { expectedRevision: h.revision, confirmation: "yes" },
      {
        expectedRevision: h.revision,
        confirmation: "publish_to_celticshustle",
        caption: "Injected",
      },
    ])
      assert.equal(
        (
          await h.request(
            "POST",
            "/api/celtics/publishing/espn-123/start",
            body,
          )
        ).status,
        400,
      );
    assert.equal(
      (await h.request("GET", "/api/celtics/publishing/espn-123/start")).status,
      405,
    );
    assert.equal(h.count(), 0);
  } finally {
    await h.close();
  }
});
test("a stale caption edit returns conflict without discarding the saved caption", async () => {
  const h = await harness();
  try {
    await h.request("POST", "/api/celtics/reviews/espn-123/caption", {
      caption: "First",
      expectedRevision: h.revision,
    });
    const r = await h.request("POST", "/api/celtics/reviews/espn-123/caption", {
      caption: "Second",
      expectedRevision: h.revision,
    });
    assert.equal(r.status, 409);
    assert.equal(r.data.review.caption, "First");
    assert.equal(h.count(), 0);
  } finally {
    await h.close();
  }
});
