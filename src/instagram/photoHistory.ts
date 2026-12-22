import {
  isRecord,
  parseInstagramPhotoPosts,
} from "../celtics/photoValidation.js";
import type { InstagramPhotoLookupOutcome } from "./photoSource.js";
import type { CelticsPhotoCandidate } from "../celtics/photoTypes.js";
export type InstagramPhotoWindow = { startsAt: string; endsAt: string };
export type FetchInstagramPhotoWindow = (
  window: InstagramPhotoWindow,
  signal?: AbortSignal,
) => Promise<InstagramPhotoLookupOutcome>;

export async function fetchInstagramPhotoHistory(
  accountId: string,
  accessToken: string,
  window: InstagramPhotoWindow,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<InstagramPhotoLookupOutcome> {
  signal?.throwIfAborted();
  const start = Date.parse(window.startsAt),
    end = Date.parse(window.endsAt);
  if (
    !/^\d+$/.test(accountId) ||
    !accessToken.trim() ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start > end ||
    end - start > 86400000
  )
    return { status: "unavailable" };
  const bounded = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
    : AbortSignal.timeout(45000);
  const photos: CelticsPhotoCandidate[] = [],
    seenPhotos = new Set<string>(),
    seenCursors = new Set<string>();
  let after: string | undefined,
    previousTime = Infinity;
  try {
    for (let page = 0; page < 50; page++) {
      bounded.throwIfAborted();
      const url = new URL(`https://graph.facebook.com/v27.0/${accountId}`);
      url.searchParams.set(
        "fields",
        `business_discovery.username(celtics){username,media.limit(100)${after ? `.after(${after})` : ""}{id,media_type,caption,timestamp,permalink,media_url,children.limit(20){id,media_type,media_url}}}`,
      );
      const response = await fetcher(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.any([bounded, AbortSignal.timeout(10000)]),
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      bounded.throwIfAborted();
      if (!response.ok) {
        await response.body?.cancel();
        return { status: "unavailable" };
      }
      const data: unknown = await response.json();
      bounded.throwIfAborted();
      if (
        !isRecord(data) ||
        !isRecord(data.business_discovery) ||
        data.business_discovery.username !== "celtics" ||
        !isRecord(data.business_discovery.media)
      )
        return { status: "unavailable" };
      const media = data.business_discovery.media;
      if (!Array.isArray(media.data) || media.data.length > 100)
        return { status: "unavailable" };
      const inWindow: unknown[] = [];
      for (const post of media.data) {
        if (!isRecord(post) || typeof post.timestamp !== "string")
          return { status: "unavailable" };
        const posted = Date.parse(post.timestamp);
        if (!Number.isFinite(posted) || posted > previousTime)
          return { status: "unavailable" };
        previousTime = posted;
        if (posted >= start && posted <= end) inWindow.push(post);
      }
      for (let i = 0; i < inWindow.length; i += 20)
        for (const p of parseInstagramPhotoPosts(inWindow.slice(i, i + 20))) {
          if (seenPhotos.has(p.id)) continue;
          seenPhotos.add(p.id);
          photos.push(p);
          if (photos.length === 40) return { status: "available", photos };
        }
      if (previousTime < start || !media.data.length)
        return { status: "available", photos };
      const cursors =
        isRecord(media.paging) && isRecord(media.paging.cursors)
          ? media.paging.cursors
          : null;
      if (cursors?.after === undefined) return { status: "available", photos };
      if (
        typeof cursors.after !== "string" ||
        !/^[A-Za-z0-9_=-]{1,2048}$/.test(cursors.after) ||
        seenCursors.has(cursors.after)
      )
        return { status: "unavailable" };
      after = cursors.after;
      seenCursors.add(after);
    }
    return photos.length
      ? { status: "available", photos }
      : { status: "unavailable" };
  } catch {
    signal?.throwIfAborted();
    return { status: "unavailable" };
  }
}
