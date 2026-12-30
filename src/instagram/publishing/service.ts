import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { CelticsPostReview } from "../../celtics/reviewTypes.js";
import type { ImageHost } from "./cloudinary.js";
import type { PublishingApi } from "./meta.js";
export type PostKind = "final" | "gameday";
export type Publication = {
  id: string;
  kind: PostKind;
  draftId: string;
  revision: string;
  imageSha256: string;
  caption: string;
  status: "preparing" | "publishing" | "published" | "uncertain" | "failed";
  createdAt: string;
  updatedAt: string;
  containerId: string | null;
  mediaId: string | null;
  permalink: string | null;
  message: string;
};
type File = {
  version: 1;
  posts: Publication[];
  assets: { id: string; createdAt: string }[];
};
type ReviewSource = {
  getByDraftId: (id: string) => Promise<CelticsPostReview | undefined>;
  getImageForReview: (
    id: string,
    hash: string,
  ) => Promise<Uint8Array | undefined>;
};
export type PublishingDependencies = {
  reviews: Record<PostKind, ReviewSource>;
  confirmGameday: (
    id: string,
    sourceCaption: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
  host: ImageHost | undefined;
  api: PublishingApi | undefined;
  jpeg: (bytes: Uint8Array, signal?: AbortSignal) => Promise<Uint8Array>;
  now?: () => number;
  pollDelayMs?: number;
};
export function createPublishingService(
  path: string,
  deps: PublishingDependencies,
) {
  const now = deps.now ?? Date.now;
  let queue: Promise<unknown> = Promise.resolve(),
    active:
      | { kind: PostKind; draftId: string; controller: AbortController }
      | undefined,
    closed = false,
    job: Promise<void> | undefined;
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const result = queue.then(fn);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const load = async (): Promise<File> => {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, "utf8"));
    } catch (e) {
      if (e && typeof e === "object" && "code" in e && e.code === "ENOENT")
        return { version: 1, posts: [], assets: [] };
      throw e;
    }
    const f = raw as File;
    if (
      !f ||
      f.version !== 1 ||
      !Array.isArray(f.posts) ||
      f.posts.length > 500 ||
      !Array.isArray(f.assets) ||
      f.assets.length > 1000
    )
      throw new Error("Invalid publishing journal.");
    const keys = new Set();
    for (const p of f.posts) {
      const key = `${p.kind}/${p.draftId}`;
      if (
        !p ||
        !["final", "gameday"].includes(p.kind) ||
        !/^espn-\d+$/.test(p.draftId) ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
          p.id,
        ) ||
        !/^[a-f0-9]{64}$/.test(p.revision) ||
        !/^[a-f0-9]{64}$/.test(p.imageSha256) ||
        typeof p.caption !== "string" ||
        p.caption.length > 2200 ||
        ![
          "preparing",
          "publishing",
          "published",
          "uncertain",
          "failed",
        ].includes(p.status) ||
        !Number.isFinite(Date.parse(p.createdAt)) ||
        !Number.isFinite(Date.parse(p.updatedAt)) ||
        typeof p.message !== "string" ||
        p.message.length > 600 ||
        keys.has(key)
      )
        throw new Error("Invalid publishing record.");
      keys.add(key);
      for (const id of [p.containerId, p.mediaId])
        if (id !== null && (typeof id !== "string" || !/^\d+$/.test(id)))
          throw new Error("Invalid publishing ID.");
      if (
        p.permalink !== null &&
        (typeof p.permalink !== "string" ||
          !/^https:\/\/www\.instagram\.com\/(p|reel)\/[A-Za-z0-9_-]+\/$/.test(
            p.permalink,
          ))
      )
        throw new Error("Invalid post link.");
    }
    for (const a of f.assets)
      if (
        !a ||
        !/^jarvis-publish\/[a-f0-9-]{36}$/.test(a.id) ||
        !Number.isFinite(Date.parse(a.createdAt))
      )
        throw new Error("Invalid cleanup record.");
    return f;
  };
  const save = async (file: File) => {
    await mkdir(dirname(path), { recursive: true });
    const temp = join(dirname(path), `instagram-${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(file), { flag: "wx", mode: 0o600 });
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
  };
  const recover = async () => {
    const file = await load();
    let changed = false;
    for (const p of file.posts)
      if (
        ["preparing", "publishing"].includes(p.status) &&
        !(active?.kind === p.kind && active.draftId === p.draftId)
      ) {
        p.status = p.status === "publishing" ? "uncertain" : "failed";
        p.message =
          p.status === "uncertain"
            ? "Publishing was interrupted. Check Instagram status; this post will not be resent automatically."
            : "Preparation was interrupted before publication. Inspect the saved post before explicitly retrying.";
        p.updatedAt = new Date(now()).toISOString();
        changed = true;
      }
    if (changed) await save(file);
    return file;
  };
  const update = (id: string, patch: Partial<Publication>) =>
    serial(async () => {
      const f = await load(),
        p = f.posts.find((p) => p.id === id);
      if (!p) throw new Error("Missing publishing reservation.");
      Object.assign(p, patch, { updatedAt: new Date(now()).toISOString() });
      await save(f);
    });
  const cleanup = async (publicId: string) => {
    if (closed || !deps.host) return;
    try {
      await deps.host.remove(publicId);
      await serial(async () => {
        const f = await load();
        f.assets = f.assets.filter((a) => a.id !== publicId);
        await save(f);
      });
    } catch {
      console.error(
        "[instagram-publish] Temporary image cleanup is pending; it will be retried while JARVIS runs.",
      );
    }
  };
  const execute = async (
    p: Publication,
    operation: NonNullable<typeof active>,
  ) => {
    const signal = operation.controller.signal,
      publicId = `jarvis-publish/${p.id}`;
    let publishing = false;
    const timer = setTimeout(() => operation.controller.abort(), 180000);
    timer.unref();
    try {
      const account = await deps.api!.account(signal);
      const current = await deps.reviews[p.kind].getByDraftId(p.draftId);
      if (
        !current ||
        current.status !== "approved" ||
        current.revision !== p.revision
      )
        throw new Error("Approved post changed.");
      if (
        p.kind === "gameday" &&
        !(await deps.confirmGameday(
          p.draftId,
          current.sourceCaption ?? current.caption,
          signal,
        ))
      )
        throw new Error("Gameday facts changed.");
      const bytes = await deps.reviews[p.kind].getImageForReview(
        p.draftId,
        p.imageSha256,
      );
      if (!bytes) throw new Error("Approved image unavailable.");
      const jpeg = await deps.jpeg(bytes, signal);
      signal.throwIfAborted();
      const url = await deps.host!.upload(jpeg, publicId, signal);
      signal.throwIfAborted();
      const container = await deps.api!.create(account, url, p.caption, signal);
      await update(p.id, { containerId: container });
      let ready = false;
      for (let i = 0; i < 30; i++) {
        signal.throwIfAborted();
        const state = await deps.api!.status(container, signal);
        if (state === "FINISHED") {
          ready = true;
          break;
        }
        if (state !== "IN_PROGRESS") throw new Error("Container not ready.");
        await delay(deps.pollDelayMs ?? 2000, undefined, { signal });
      }
      if (!ready) throw new Error("Instagram preparation timed out.");
      const latest = await deps.reviews[p.kind].getByDraftId(p.draftId);
      if (
        !latest ||
        latest.revision !== p.revision ||
        latest.status !== "approved"
      )
        throw new Error("Approved version changed.");
      if (
        p.kind === "gameday" &&
        !(await deps.confirmGameday(
          p.draftId,
          latest.sourceCaption ?? latest.caption,
          signal,
        ))
      )
        throw new Error("Gameday facts changed.");
      signal.throwIfAborted();
      await update(p.id, {
        status: "publishing",
        message:
          "Publishing the approved image and saved caption to @celticshustle…",
      });
      signal.throwIfAborted();
      publishing = true;
      const mediaId = await deps.api!.publish(account, container, signal);
      let permalink: string | null = null;
      try {
        permalink = await deps.api!.permalink(mediaId, signal);
      } catch {}
      await update(p.id, {
        status: "published",
        mediaId,
        permalink,
        message:
          "Published to @celticshustle. This game will not be published again by JARVIS.",
      });
    } catch {
      try {
        await update(p.id, {
          status: publishing ? "uncertain" : "failed",
          message: publishing
            ? "Instagram's publishing reply was not confirmed. Check Instagram status and your profile; no automatic resend will be made."
            : "Preparation did not reach publication. Check image hosting, Instagram permissions, and the approved post; Gameday details must still be current. Nothing was automatically retried.",
        });
      } catch {
        console.error(
          "[instagram-publish] Status save was not confirmed. Inspect Instagram before any further action.",
        );
      }
    } finally {
      clearTimeout(timer);
      if (active === operation) active = undefined;
      await cleanup(publicId);
    }
  };
  const start = (kind: PostKind, id: string, revision: string, retry = false) =>
    serial(async () => {
      if (closed) throw new Error("Publishing is stopping.");
      if (
        !["final", "gameday"].includes(kind) ||
        !/^espn-\d+$/.test(id) ||
        !/^[a-f0-9]{64}$/.test(revision)
      )
        throw new Error("Invalid publish request.");
      if (!deps.host || !deps.api) return { status: "unconfigured" as const };
      const f = await recover(),
        old = f.posts.find((p) => p.kind === kind && p.draftId === id);
      if (old && (!retry || old.status !== "failed"))
        return {
          status: "existing" as const,
          publication: structuredClone(old),
        };
      if (active) return { status: "busy" as const };
      if ((!old && f.posts.length >= 500) || f.assets.length >= 1000)
        throw new Error("Publishing history is full.");
      const review = await deps.reviews[kind].getByDraftId(id);
      if (
        !review ||
        review.revision !== revision ||
        review.status !== "approved"
      )
        return { status: "conflict" as const };
      const stamp = new Date(now()).toISOString(),
        p: Publication = {
          id: randomUUID(),
          kind,
          draftId: id,
          revision,
          imageSha256: review.imageSha256,
          caption: review.caption,
          status: "preparing",
          createdAt: stamp,
          updatedAt: stamp,
          containerId: null,
          mediaId: null,
          permalink: null,
          message:
            "Preparing the approved post for Instagram. Publication was explicitly requested.",
        };
      const operation = {
        kind,
        draftId: id,
        controller: new AbortController(),
      };
      active = operation;
      try {
        f.posts = f.posts
          .filter((p) => !(p.kind === kind && p.draftId === id))
          .concat(p);
        f.assets.push({ id: `jarvis-publish/${p.id}`, createdAt: stamp });
        await save(f);
      } catch (e) {
        active = undefined;
        throw e;
      }
      if (closed) operation.controller.abort();
      job = execute(p, operation);
      return { status: "started" as const, publication: structuredClone(p) };
    });
  const get = (kind: PostKind, id: string) =>
    serial(async () => {
      const f = await recover();
      return {
        configured: !!deps.host && !!deps.api,
        busy: !!active,
        publication: structuredClone(
          f.posts.find((p) => p.kind === kind && p.draftId === id) ?? null,
        ),
        account: "celticshustle",
      };
    });
  const edit = <T>(
    kind: PostKind,
    id: string,
    fn: () => Promise<T>,
  ): Promise<T> =>
    serial(async () => {
      const f = await recover(),
        p = f.posts.find((p) => p.kind === kind && p.draftId === id);
      if (p && ["preparing", "publishing", "uncertain"].includes(p.status))
        throw new Error("Resolve publishing status before changing this post.");
      return fn();
    });
  const reconcile = async (kind: PostKind, id: string) => {
    const state = await get(kind, id);
    const p = state.publication;
    if (!p || p.status !== "uncertain" || !p.containerId || !deps.api)
      return state;
    const status = await deps.api.status(p.containerId);
    if (status === "PUBLISHED")
      await update(p.id, {
        status: "published",
        message:
          "Instagram confirms this container was published. Check @celticshustle; no resend will be made.",
      });
    return get(kind, id);
  };
  const sweep = setInterval(() => {
    void serial(async () => {
      const f = await load();
      return f.assets.filter((a) => Date.parse(a.createdAt) < now() - 3600000);
    })
      .then(async (assets) => {
        for (const a of assets) await cleanup(a.id);
      })
      .catch(() => {});
  }, 60000);
  sweep.unref();
  return {
    start,
    get,
    edit,
    reconcile,
    stop: () => {
      closed = true;
      clearInterval(sweep);
      active?.controller.abort();
    },
    whenIdle: () => job ?? Promise.resolve(),
  };
}
