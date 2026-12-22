import { fetchInstagramPhotoHistory, type FetchInstagramPhotoWindow } from "./photoHistory.js";
import {
  isRecord,
  parseInstagramPhotoResponse,
} from "../celtics/photoValidation.js";
import type { CelticsPhotoCandidate } from "../celtics/photoTypes.js";

export type InstagramPhotoLookupOutcome =
  | { status: "available"; photos: CelticsPhotoCandidate[] }
  | { status: "unavailable" };

export const fetchInstagramPhotoCandidates = async (
  igUserId: string,
  accessToken: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<InstagramPhotoLookupOutcome> => {
  signal?.throwIfAborted();

  if (!igUserId.match(/^[0-9]+$/) || !accessToken.trim().length)
    return { status: "unavailable" };

  const url = new URL(`https://graph.facebook.com/v27.0/${igUserId}`);
  url.searchParams.set(
    "fields",
    "business_discovery.username(celtics){username,media.limit(20){id,media_type,caption,timestamp,permalink,media_url,children.limit(20){id,media_type,media_url}}}",
  );

  const timeoutSignal = AbortSignal.timeout(10_000);
  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  try {
    const response = await fetcher(url, {
      method: "GET",
      redirect: "error",
      signal: requestSignal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    signal?.throwIfAborted();

    if (!response.ok) {
      await response.body?.cancel();
      return { status: "unavailable" };
    }

    const data: unknown = await response.json();
    signal?.throwIfAborted();

    const photos = parseInstagramPhotoResponse(data);
    if (photos === null) return { status: "unavailable" };
    else return { status: "available", photos };
  } catch (error) {
    signal?.throwIfAborted();
    return { status: "unavailable" };
  }
};

export const findInstagramAccountId = async (
  accessToken: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string | null> => {
  signal?.throwIfAborted();
  if (!accessToken.trim().length) return null;

  const url = new URL(
    "https://graph.facebook.com/v27.0/me/assigned_instagram_accounts",
  );

  url.searchParams.set("fields", "id,username");

  const timeoutSignal = AbortSignal.timeout(10_000);
  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  try {
    const response = await fetcher(url, {
      method: "GET",
      redirect: "error",
      signal: requestSignal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    signal?.throwIfAborted();
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }

    const data: unknown = await response.json();
    signal?.throwIfAborted();

    if (!isRecord(data) || !Array.isArray(data.data)) return null;
    for (const account of data.data) {
      if (!isRecord(account)) continue;
      if (
        typeof account.username === "string" &&
        account.username.toLowerCase() === "celticshustle"
      ) {
        if (typeof account.id === "string" && account.id.match(/^[0-9]+$/))
          return account.id;
      }
    }

    return null;
  } catch (error) {
    signal?.throwIfAborted();
    return null;
  }
};

export const createInstagramPhotoSource = (
  accessToken: string | undefined,
  fetcher: typeof fetch = fetch,
) => {
  let accountId: string | null = null;

  const fetchPhotos = async (
    signal?: AbortSignal,
  ): Promise<InstagramPhotoLookupOutcome> => {
    signal?.throwIfAborted();
    if (!accessToken?.trim()) return { status: "unavailable" };

    if (accountId === null) {
      const id = await findInstagramAccountId(accessToken, signal, fetcher);
      signal?.throwIfAborted();
      if (id === null) return { status: "unavailable" };
      accountId = id;
    }

    return fetchInstagramPhotoCandidates(accountId, accessToken, signal, fetcher);
  };

  let historyCache: { key: string; expiresAt: number; result: InstagramPhotoLookupOutcome } | undefined;
  const fetchPhotosInWindow: FetchInstagramPhotoWindow = async (window, signal) => {
    signal?.throwIfAborted();
    if (!accessToken?.trim()) return { status: "unavailable" };
    const key = `${window.startsAt}/${window.endsAt}`;
    if (historyCache?.key === key && historyCache.expiresAt > Date.now()) return structuredClone(historyCache.result);
    if (accountId === null) {
      const id = await findInstagramAccountId(accessToken, signal, fetcher);
      signal?.throwIfAborted();
      if (id === null) return { status: "unavailable" };
      accountId = id;
    }
    const result = await fetchInstagramPhotoHistory(accountId, accessToken, window, signal, fetcher);
    signal?.throwIfAborted();
    if (result.status === "available") historyCache = { key, expiresAt: Date.now() + 60000, result: structuredClone(result) };
    return result;
  };
  return { fetchPhotos, fetchPhotosInWindow };
};
