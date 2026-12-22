import { fileURLToPath } from "node:url";
import { createGamedayService } from "./service.js";
import { createGamedayPhotoService } from "./photos.js";
import { createCelticsPostReviewService } from "../reviewService.js";
import { createCelticsPhotoPreviewCache } from "../photoPreviewCache.js";
import { createCelticsPhotoPreviewService } from "../photoPreviewService.js";
import { downloadInstagramPhoto } from "../../instagram/photoDownload.js";
import { decodeCelticsPhoto } from "../photoDecode.js";
import { renderGamedayPost } from "./render.js";
import type { FetchInstagramPhotoWindow } from "../../instagram/photoHistory.js";

export function createGamedayServices(
  fetchPhotosInWindow: FetchInstagramPhotoWindow,
) {
  const service = createGamedayService(
    fileURLToPath(
      new URL("../../../data/celtics-gameday-drafts.json", import.meta.url),
    ),
  );
  const reviews = createCelticsPostReviewService(
    fileURLToPath(
      new URL("../../../data/celtics-gameday-reviews.json", import.meta.url),
    ),
    fileURLToPath(
      new URL("../../../data/celtics-gameday-images/", import.meta.url),
    ),
    service.getById,
  );
  const lookup = createGamedayPhotoService({
    getDraft: service.getById,
    fetchPhotosInWindow,
  });
  const cache = createCelticsPhotoPreviewCache();
  const previews = createCelticsPhotoPreviewService({
    lookup,
    cache,
    download: downloadInstagramPhoto,
    decode: decodeCelticsPhoto,
  });
  const renderer = {
    renderForReview: async (
      id: string,
      path: string,
      revision: string | null,
      signal?: AbortSignal,
    ) => {
      const draft = await service.getById(id);
      if (!draft) throw new Error("The Gameday draft was not found.");
      const rendered = await renderGamedayPost(draft, path, signal);
      signal?.throwIfAborted();
      return reviews.importForReview(id, rendered.png, revision, draft.caption);
    },
  };
  return { service, reviews, renderer, photos: { lookup, cache, previews } };
}
