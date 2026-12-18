import { matchPhotosToGame } from "./photoMatching.js";
import type { CelticsFinalScoreDraft } from "./types.js";
import type { CelticsPhotoMatch } from "./photoTypes.js";
import type { InstagramPhotoLookupOutcome } from "../instagram/photoSource.js";

export type CelticsPhotoServiceDependencies = {
  getDraft: (draftId: string) => Promise<CelticsFinalScoreDraft | undefined>;
  fetchPhotos: (signal?: AbortSignal) => Promise<InstagramPhotoLookupOutcome>;
};

export type CelticsPhotoServiceOutcome =
  | { status: "available"; matches: CelticsPhotoMatch[] }
  | { status: "not_found" }
  | { status: "unavailable" };

export const createCelticsPhotoService = (
  dependencies: CelticsPhotoServiceDependencies,
) => {
  const findForDraft = async (
    draftId: string,
    signal?: AbortSignal,
  ): Promise<CelticsPhotoServiceOutcome> => {
    signal?.throwIfAborted();
    const draft = await dependencies.getDraft(draftId);
    if (draft === undefined) return { status: "not_found" };

    signal?.throwIfAborted();
    const result = await dependencies.fetchPhotos(signal);

    signal?.throwIfAborted();
    if (result.status === "unavailable") return { status: "unavailable" };
    const matches = matchPhotosToGame(result.photos, draft.game);

    return { status: "available", matches };
  };

  return { findForDraft };
};
