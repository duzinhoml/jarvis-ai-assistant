import { randomUUID } from "node:crypto";
import type {
  CelticsPhotoPreview,
  CelticsDecodedPhoto,
  CelticsPhotoMatch,
} from "./photoTypes.js";

type CachedPhoto = {
  preview: CelticsPhotoPreview;
  photo: CelticsDecodedPhoto;
  expiresAt: number;
};

const MAX_PHOTOS: number = 8;
const MAX_TOTAL_BYTES: number = 40 * 1024 * 1024;
const PHOTO_TTL_MS: number = 10 * 60 * 1000;

export const createCelticsPhotoPreviewCache = (
  now: () => number = Date.now,
) => {
  const entries = new Map<string, CachedPhoto>();
  let totalBytes: number = 0;

  const removeEntry = (id: string) => {
    const entry = entries.get(id);
    if (entry === undefined) return;

    totalBytes -= entry.photo.bytes.byteLength;
    entries.delete(id);
  };

  const removeExpired = () => {
    const currentTime = now();
    for (const [id, entry] of entries) {
      if (entry.expiresAt <= currentTime) removeEntry(id);
    }
  };

  const add = (
    draftId: string,
    match: CelticsPhotoMatch,
    photo: CelticsDecodedPhoto,
  ): CelticsPhotoPreview => {
    if (draftId !== `espn-${match.gameId}`) {
      throw new Error(
        "The photo candidate does not belong to the selected saved game.",
      );
    }

    const photoBytes = photo.bytes.byteLength;
    if (!photoBytes || photoBytes > 10_485_760)
      throw new Error("The decoded photo is empty or exceeds the 10 MB limit.");

    removeExpired();

    while (
      entries.size >= MAX_PHOTOS ||
      totalBytes + photoBytes > MAX_TOTAL_BYTES
    ) {
      const oldestId = entries.keys().next().value;
      if (oldestId === undefined) {
        throw new Error(
          "The photo preview cache could not make room for this image.",
        );
      }

      removeEntry(oldestId);
    }

    const preview: CelticsPhotoPreview = {
      id: randomUUID(),
      draftId,
      sourceUrl: match.photo.sourceUrl,
      postedAt: match.photo.postedAt,
      caption: match.photo.caption,
      width: photo.width,
      height: photo.height,
      opponentMentioned: match.opponentMentioned,
    };

    entries.set(preview.id, {
      preview: { ...preview },
      photo: { ...photo, bytes: Uint8Array.from(photo.bytes) },
      expiresAt: now() + PHOTO_TTL_MS,
    });

    totalBytes += photoBytes;

    return { ...preview };
  };

  const get = (draftId: string, id: string): CachedPhoto | undefined => {
    removeExpired();
    const entry = entries.get(id);
    if (entry === undefined || entry.preview.draftId !== draftId)
      return undefined;

    return {
      ...entry,
      preview: { ...entry.preview },
      photo: { ...entry.photo, bytes: Uint8Array.from(entry.photo.bytes) },
    };
  };

  const list = (draftId: string): CelticsPhotoPreview[] => {
    removeExpired();
    const previews: CelticsPhotoPreview[] = [];

    for (const entry of entries.values()) {
      if (entry.preview.draftId === draftId)
        previews.push({ ...entry.preview });
    }

    return previews;
  };

  return { add, get, list };
};
