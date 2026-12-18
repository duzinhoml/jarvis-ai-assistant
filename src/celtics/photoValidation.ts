import type { CelticsPhotoCandidate } from "./photoTypes.js";

export const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

const parseInstagramPostUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      (url.hostname !== "www.instagram.com" &&
        url.hostname !== "instagram.com") ||
      url.username.length ||
      url.password.length ||
      url.port.length ||
      !url.pathname.match(/^\/p\/[A-Za-z0-9_-]+\/$/)
    ) {
      return null;
    }

    return `https://www.instagram.com${url.pathname}`;
  } catch (error) {
    return null;
  }
};

const parseInstagramMediaId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  if (!value.match(/^[0-9]+$/)) return null;

  return value;
};

const parseInstagramTimestamp = (value: unknown): string | null => {
  if (typeof value !== "string") return null;

  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;

  return new Date(milliseconds).toISOString();
};

export const parseInstagramImageUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      (url.hostname !== "cdninstagram.com" &&
        !url.hostname.endsWith(".cdninstagram.com") &&
        url.hostname !== "fbcdn.net" &&
        !url.hostname.endsWith(".fbcdn.net")) ||
      url.username.length ||
      url.password.length ||
      url.port.length
    ) {
      return null;
    }

    url.hash = "";

    return url.href;
  } catch (error) {
    return null;
  }
};

export const parseInstagramImagePost = (
  value: unknown,
): CelticsPhotoCandidate | null => {
  if (!isRecord(value) || value.media_type !== "IMAGE") return null;

  const id = parseInstagramMediaId(value.id);
  const imageUrl = parseInstagramImageUrl(value.media_url);
  const sourceUrl = parseInstagramPostUrl(value.permalink);
  const postedAt = parseInstagramTimestamp(value.timestamp);

  if (
    id === null ||
    imageUrl === null ||
    sourceUrl === null ||
    postedAt === null
  ) {
    return null;
  }

  let caption: string = "";

  if (value.caption !== undefined) {
    if (typeof value.caption !== "string") return null;
    if (value.caption.length > 10_000) return null;

    caption = value.caption;
  }

  return {
    id,
    postId: id,
    imageUrl,
    sourceUrl,
    postedAt,
    caption,
  };
};

export const parseInstagramCarouselPost = (
  value: unknown,
): CelticsPhotoCandidate[] => {
  if (!isRecord(value) || value.media_type !== "CAROUSEL_ALBUM") return [];

  const postId = parseInstagramMediaId(value.id);
  if (postId === null) return [];

  if (!isRecord(value.children) || !Array.isArray(value.children.data))
    return [];

  const candidates: CelticsPhotoCandidate[] = [];

  for (const child of value.children.data.slice(0, 20)) {
    if (!isRecord(child) || child.media_type !== "IMAGE") continue;

    const candidate = parseInstagramImagePost({
      id: child.id,
      media_type: child.media_type,
      media_url: child.media_url,
      permalink: value.permalink,
      timestamp: value.timestamp,
      caption: value.caption,
    });

    if (candidate === null) continue;

    candidates.push({
      ...candidate,
      postId: postId,
    });
  }

  return candidates;
};

export const parseInstagramPhotoPosts = (
  value: unknown,
): CelticsPhotoCandidate[] => {
  if (!Array.isArray(value)) return [];

  const candidates: CelticsPhotoCandidate[] = [];
  const seen = new Set<string>();

  for (const post of value.slice(0, 20)) {
    const parsedPost = parseInstagramImagePost(post);
    const photos =
      parsedPost === null ? parseInstagramCarouselPost(post) : [parsedPost];

    for (const photo of photos) {
      if (seen.has(photo.id)) continue;
      seen.add(photo.id);
      candidates.push(photo);

      if (candidates.length === 40) return candidates;
    }
  }

  return candidates;
};

export const parseInstagramPhotoResponse = (
  value: unknown,
): CelticsPhotoCandidate[] | null => {
  if (!isRecord(value)) return null;

  if (!isRecord(value.business_discovery)) return null;
  const account = value.business_discovery;

  if (
    typeof account.username !== "string" ||
    account.username.toLowerCase() !== "celtics"
  ) {
    return null;
  }

  if (!isRecord(account.media) || !Array.isArray(account.media.data))
    return null;

  return parseInstagramPhotoPosts(account.media.data);
};
