import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import type { RequestListener, IncomingHttpHeaders } from "node:http";
import { PNG } from "pngjs";
import { createWorkflowServer } from "../web/server.js";
import { gamedayPreview } from "../web/gamedayPreview.js";
const origin = "http://127.0.0.1:3210",
  base = "/api/celtics/gameday",
  png = PNG.sync.write(new PNG({ width: 1080, height: 1350 }));
async function setup(t: { after: (fn: () => void) => void }) {
  const h = gamedayPreview(png);
  t.after(h.close);
  let renders = 0;
  const deps = {
    ...h.dependencies,
    renderer: {
      renderForReview: async (id: string, path: string, rev: string | null) => {
        renders++;
        assert.deepEqual(await readFile(path), png);
        return h.dependencies.reviews.importForReview(id, png, rev);
      },
    },
  };
  const server = createWorkflowServer(
    {} as never,
    origin,
    () => false,
    "https://jarvis.example.ts.net",
    undefined,
    undefined,
    undefined,
    deps,
  );
  const listener = server.listeners("request")[0] as RequestListener;
  async function request(
    method: string,
    url: string,
    body?: Buffer | string,
    headers: IncomingHttpHeaders = {},
  ) {
    const req = Object.assign(new EventEmitter(), {
      method,
      url,
      headers: {
        host: "127.0.0.1:3210",
        ...(method === "POST"
          ? { origin, "x-jarvis-request": "workflow" }
          : {}),
        ...headers,
      },
      resume() {},
    });
    const res = Object.assign(new EventEmitter(), {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      bytes: Buffer.alloc(0),
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) {
        this.headers[k.toLowerCase()] = v;
      },
      end(v: string | Buffer) {
        this.bytes = Buffer.from(v);
        this.writableEnded = true;
      },
    });
    const pending = listener(req as never, res as never);
    if (body !== undefined) req.emit("data", Buffer.from(body));
    req.emit("end");
    await pending;
    return {
      status: res.statusCode,
      data: res.headers["content-type"]?.startsWith("application/json")
        ? JSON.parse(res.bytes.toString())
        : null,
      bytes: res.bytes,
      headers: res.headers,
    };
  }
  return { ...h, request, renders: () => renders };
}
test("Gameday routes preserve host, origin, workflow header and method protections", async (t) => {
  const h = await setup(t);
  assert.equal(
    (
      await h.request("POST", `${base}/verify`, undefined, {
        origin: "https://other.example",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await h.request("POST", `${base}/verify`, undefined, {
        "x-jarvis-request": undefined,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await h.request("GET", `${base}/drafts`, undefined, {
        host: "other.example",
      })
    ).status,
    403,
  );
  assert.equal((await h.request("GET", `${base}/verify`)).status, 405);
  assert.equal((await h.request("POST", `${base}/drafts`)).status, 405);
  assert.equal(
    (
      await h.request("POST", `${base}/verify`, undefined, {
        host: "jarvis.example.ts.net",
        origin: "https://jarvis.example.ts.net",
      })
    ).status,
    200,
  );
  assert.equal(h.renders(), 0);
});
test("Gameday API verifies without duplicates and keeps Final Score namespace isolated", async (t) => {
  const h = await setup(t);
  assert.deepEqual((await h.request("GET", `${base}/drafts`)).data, {
    drafts: [],
  });
  const r = await h.request("POST", `${base}/verify`);
  assert.equal(r.data.status, "verified");
  await h.request("POST", `${base}/verify`);
  assert.equal(
    (await h.request("GET", `${base}/drafts`)).data.drafts.length,
    1,
  );
  const id = r.data.draft.id;
  assert.deepEqual((await h.request("GET", `${base}/reviews/${id}`)).data, {
    review: null,
  });
  assert.equal(
    (await h.request("GET", `/api/celtics/reviews/${id}`)).status,
    503,
  );
  const p = await h.request("POST", `${base}/photos/${id}/suggestions`);
  assert.equal(p.data.suggestions.length, 1);
  assert.equal(p.data.suggestions[0].opponentMentioned, true);
  assert.equal(p.headers["cache-control"], "no-store");
  assert.equal(p.headers["access-control-allow-origin"], undefined);
});
test("Gameday preparation and approval refuse outdated game details and stale review revisions", async (t) => {
  const h = await setup(t);
  const d = (await h.request("POST", `${base}/verify`)).data.draft;
  const path = `${base}/reviews/${d.id}`;
  const headers = {
    "content-type": "image/png",
    "x-jarvis-review-revision": "none",
    "x-jarvis-game-revision": d.revision,
  };
  assert.equal(
    (
      await h.request("POST", `${path}/render`, png, {
        ...headers,
        "x-jarvis-game-revision": undefined,
      })
    ).status,
    400,
  );
  h.changeRecords();
  assert.equal(
    (await h.request("POST", `${path}/render`, png, headers)).data.status,
    "game_changed",
  );
  assert.equal(h.renders(), 0);
  const updated = (await h.request("POST", `${base}/verify`)).data.draft;
  const prepared = await h.request("POST", `${path}/render`, png, {
    ...headers,
    "x-jarvis-game-revision": updated.revision,
  });
  assert.equal(prepared.status, 200);
  assert.equal(prepared.data.review.status, "awaiting_review");
  assert.match(prepared.data.review.caption, /22-8/);
  const body = JSON.stringify({
    status: "approved",
    expectedRevision: prepared.data.review.revision,
  });
  assert.equal(
    (
      await h.request("POST", `${path}/decision`, body, {
        "x-jarvis-game-revision": d.revision,
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await h.request("POST", `${path}/decision`, body, {
        "x-jarvis-game-revision": updated.revision,
      })
    ).data.review.status,
    "approved",
  );
  assert.equal(
    (
      await h.request("POST", `${path}/render`, png, {
        ...headers,
        "x-jarvis-game-revision": updated.revision,
      })
    ).data.status,
    "conflict",
  );
  assert.equal(h.renders(), 1);
  const image = await h.request(
    "GET",
    `${path}/images/${prepared.data.review.imageSha256}.png`,
  );
  assert.equal(image.status, 200);
  assert.deepEqual(image.bytes, png);
});

test("a changed caption during rendering cannot be paired with an older image snapshot", async (t) => {
  const h = await setup(t);
  const first = (await h.request("POST", `${base}/verify`)).data.draft;
  h.changeRecords();
  await h.request("POST", `${base}/verify`);
  await assert.rejects(
    h.dependencies.reviews.importForReview(first.id, png, null, first.caption),
  );
  assert.equal(await h.dependencies.reviews.getByDraftId(first.id), undefined);
});
