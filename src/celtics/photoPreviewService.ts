import type { createCelticsPhotoService } from "./photoService.js";
import type { createCelticsPhotoPreviewCache } from "./photoPreviewCache.js";
import type { downloadInstagramPhoto } from "../instagram/photoDownload.js";
import type { decodeCelticsPhoto } from "./photoDecode.js";
import type { CelticsPhotoPreview } from "./photoTypes.js";

export type CelticsPhotoPreviewDependencies = {
  lookup: ReturnType<typeof createCelticsPhotoService>;
  cache: ReturnType<typeof createCelticsPhotoPreviewCache>;
  download: typeof downloadInstagramPhoto;
  decode: typeof decodeCelticsPhoto;
};

export type CelticsPhotoPreviewOutcome =
  | { status: "available"; preview: CelticsPhotoPreview }
  | { status: "not_found" }
  | { status: "unavailable" };

export const createCelticsPhotoPreviewService = (
  dependencies: CelticsPhotoPreviewDependencies,
) => {
  const prepareForDraft = async (
    draftId: string,
    photoId: string,
    signal?: AbortSignal,
  ): Promise<CelticsPhotoPreviewOutcome> => {
    signal?.throwIfAborted();

    if (!draftId.match(/^espn-[0-9]+$/) || !photoId.match(/^[0-9]+$/)) {
      return { status: "not_found" };
    }

    const result = await dependencies.lookup.findForDraft(draftId, signal);
    signal?.throwIfAborted();

    if (result.status !== "available") return result;

    const match = result.matches.find((match) => match.photo.id === photoId);
    if (match === undefined) return { status: "not_found" };

    try {
      const downloaded = await dependencies.download(
        match.photo.imageUrl,
        signal,
      );

      signal?.throwIfAborted();
      if (downloaded.status === "unavailable") return { status: "unavailable" };

      const decoded = await dependencies.decode(downloaded.bytes, signal);
      signal?.throwIfAborted();

      const preview = dependencies.cache.add(draftId, match, decoded);

      return { status: "available", preview };
    } catch (error) {
      signal?.throwIfAborted();
      return { status: "unavailable" };
    }
  };

  return { prepareForDraft };
};
