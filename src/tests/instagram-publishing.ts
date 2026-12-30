import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  createPublishingService,
  type PublishingDependencies,
} from "../instagram/publishing/service.js";
import type { CelticsPostReview } from "../celtics/reviewTypes.js";
async function harness(change: Partial<PublishingDependencies> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "publish-test-")),
    path = join(dir, "publish.json");
  const review: CelticsPostReview = {
    draftId: "espn-123",
    imageSha256: "a".repeat(64),
    revision: "b".repeat(64),
    caption: "Edited caption to publish",
    sourceCaption: "Original generated caption",
    status: "approved",
    updatedAt: new Date().toISOString(),
  };
  let uploads = 0,
    creates = 0,
    publishes = 0,
    removes = 0;
  const source = {
    getByDraftId: async () => structuredClone(review),
    getImageForReview: async () => new Uint8Array([1]),
  };
  const deps: PublishingDependencies = {
    reviews: { final: source, gameday: source },
    confirmGameday: async (_, caption) => caption === review.sourceCaption,
    jpeg: async () => new Uint8Array([255, 216]),
    host: {
      upload: async () => {
        uploads++;
        return "https://res.cloudinary.com/synthetic/image/upload/x.jpg";
      },
      remove: async () => {
        removes++;
      },
    },
    api: {
      account: async () => "111",
      create: async (_, url, caption) => {
        creates++;
        assert.equal(caption, review.caption);
        assert.match(url, /^https:/);
        return "222";
      },
      status: async () => "FINISHED",
      publish: async () => {
        publishes++;
        const f = JSON.parse(await readFile(path, "utf8"));
        assert.equal(f.posts[0].status, "publishing");
        return "333";
      },
      permalink: async () => "https://www.instagram.com/p/SyntheticOnly/",
    },
    pollDelayMs: 1,
    ...change,
  };
  const service = createPublishingService(path, deps);
  return {
    dir,
    path,
    review,
    deps,
    service,
    counts: () => ({ uploads, creates, publishes, removes }),
    close: async () => {
      service.stop();
      await service.whenIdle();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
for (const kind of ["final", "gameday"] as const)
  test(`${kind} publishes only the explicitly requested approved snapshot`, async () => {
    const h = await harness();
    try {
      assert.equal((await h.service.get(kind, "espn-123")).publication, null);
      assert.equal(h.counts().publishes, 0);
      assert.equal(
        (await h.service.start(kind, "espn-123", h.review.revision)).status,
        "started",
      );
      await h.service.whenIdle();
      const p = (await h.service.get(kind, "espn-123")).publication!;
      assert.equal(p.status, "published");
      assert.equal(p.caption, h.review.caption);
      assert.equal(h.counts().publishes, 1);
      assert.equal(h.counts().removes, 1);
      assert.equal(JSON.parse(await readFile(h.path, "utf8")).assets.length, 0);
    } finally {
      await h.close();
    }
  });
test("duplicate clicks and later requests cannot create a second Instagram post", async () => {
  const h = await harness();
  try {
    const r = await Promise.all(
      Array.from({ length: 8 }, () =>
        h.service.start("final", "espn-123", h.review.revision),
      ),
    );
    assert.equal(r.filter((v) => v.status === "started").length, 1);
    await h.service.whenIdle();
    assert.equal(
      (await h.service.start("final", "espn-123", h.review.revision, true))
        .status,
      "existing",
    );
    assert.equal(h.counts().publishes, 1);
    const restart = createPublishingService(h.path, h.deps);
    assert.equal(
      (await restart.start("final", "espn-123", h.review.revision)).status,
      "existing",
    );
    restart.stop();
  } finally {
    await h.close();
  }
});
for (const reason of ["unapproved", "stale"] as const)
  test(`${reason} review makes no upload or publish request`, async () => {
    const h = await harness();
    try {
      if (reason === "unapproved") h.review.status = "awaiting_review";
      assert.equal(
        (
          await h.service.start(
            "final",
            "espn-123",
            reason === "stale" ? "c".repeat(64) : h.review.revision,
          )
        ).status,
        "conflict",
      );
      assert.equal(h.counts().uploads, 0);
      assert.equal(h.counts().publishes, 0);
    } finally {
      await h.close();
    }
  });
test("changed Gameday facts prevent upload and publication", async () => {
  const h = await harness({ confirmGameday: async () => false });
  try {
    await h.service.start("gameday", "espn-123", h.review.revision);
    await h.service.whenIdle();
    assert.equal(
      (await h.service.get("gameday", "espn-123")).publication?.status,
      "failed",
    );
    assert.equal(h.counts().uploads, 0);
    assert.equal(h.counts().publishes, 0);
  } finally {
    await h.close();
  }
});
test("a lost final acknowledgement is blocked until read-only reconciliation", async () => {
  let calls = 0,
    published = false;
  const h = await harness();
  h.deps.api!.publish = async () => {
    calls++;
    published = true;
    throw Error("Lost acknowledgement");
  };
  h.deps.api!.status = async () => (published ? "PUBLISHED" : "FINISHED");
  try {
    await h.service.start("final", "espn-123", h.review.revision);
    await h.service.whenIdle();
    assert.equal(
      (await h.service.get("final", "espn-123")).publication?.status,
      "uncertain",
    );
    assert.equal(
      (await h.service.start("final", "espn-123", h.review.revision, true))
        .status,
      "existing",
    );
    await assert.rejects(h.service.edit("final", "espn-123", async () => {}));
    assert.equal(
      (await h.service.reconcile("final", "espn-123")).publication?.status,
      "published",
    );
    assert.equal(calls, 1);
  } finally {
    await h.close();
  }
});
test("pre-publication failure requires explicit retry and cleans temporary images", async () => {
  const h = await harness();
  let attempt = 0;
  h.deps.host!.upload = async () => {
    if (++attempt === 1) throw Error("Synthetic upload failure");
    return "https://res.cloudinary.com/synthetic/image/upload/x.jpg";
  };
  try {
    await h.service.start("final", "espn-123", h.review.revision);
    await h.service.whenIdle();
    assert.equal(
      (await h.service.get("final", "espn-123")).publication?.status,
      "failed",
    );
    assert.equal(
      (await h.service.start("final", "espn-123", h.review.revision)).status,
      "existing",
    );
    assert.equal(attempt, 1);
    await h.service.start("final", "espn-123", h.review.revision, true);
    await h.service.whenIdle();
    assert.equal(h.counts().publishes, 1);
    assert.equal(h.counts().removes, 2);
  } finally {
    await h.close();
  }
});
test("manual mutations are blocked while approved publishing work is in flight", async () => {
  let entered = false;
  const h = await harness({
    jpeg: async (_, signal) => {
      entered = true;
      await delay(30000, undefined, { signal });
      return new Uint8Array([1]);
    },
  });
  try {
    await h.service.start("final", "espn-123", h.review.revision);
    while (!entered) await delay(1);
    await assert.rejects(h.service.edit("final", "espn-123", async () => {}));
    h.service.stop();
    await h.service.whenIdle();
    assert.equal(h.counts().publishes, 0);
  } finally {
    await h.close();
  }
});
test("restart recovers an interrupted publishing reservation as uncertain, never resending", async () => {
  const h = await harness();
  try {
    await h.service.start("final", "espn-123", h.review.revision);
    await h.service.whenIdle();
    const file = JSON.parse(await readFile(h.path, "utf8"));
    file.posts[0].status = "publishing";
    await writeFile(h.path, JSON.stringify(file));
    const restart = createPublishingService(h.path, h.deps);
    assert.equal(
      (await restart.get("final", "espn-123")).publication?.status,
      "uncertain",
    );
    assert.equal(
      (await restart.start("final", "espn-123", h.review.revision, true))
        .status,
      "existing",
    );
    assert.equal(h.counts().publishes, 1);
    restart.stop();
  } finally {
    await h.close();
  }
});
test("corrupt journal fails closed without provider calls", async () => {
  const h = await harness();
  try {
    await writeFile(h.path, "{bad");
    await assert.rejects(
      h.service.start("final", "espn-123", h.review.revision),
    );
    assert.equal(h.counts().uploads, 0);
  } finally {
    await h.close();
  }
});
test("missing configuration leaves manual editing available but cannot publish", async () => {
  const h = await harness({ host: undefined, api: undefined });
  try {
    assert.equal((await h.service.get("final", "espn-123")).configured, false);
    assert.equal(
      (await h.service.start("final", "espn-123", h.review.revision)).status,
      "unconfigured",
    );
    assert.equal(
      await h.service.edit("final", "espn-123", async () => "editable"),
      "editable",
    );
  } finally {
    await h.close();
  }
});
