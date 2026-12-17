import { renderCelticsPost } from "./render.js";
import type { CelticsFinalScoreDraft } from "./types.js";
import type { CelticsPostReviewSaveOutcome } from "./reviewStore.js";

export type CelticsRenderReviewDependencies = {
  getDraft: (draftId: string) => Promise<CelticsFinalScoreDraft | undefined>;
  importForReview: (
    draftId: string,
    bytes: Uint8Array,
    expectedRevision: string | null,
  ) => Promise<CelticsPostReviewSaveOutcome>;
};

export const createCelticsRenderReviewService = (
  dependencies: CelticsRenderReviewDependencies,
) => {
  const renderForReview = async (
    draftId: string,
    photoPath: string,
    expectedRevision: string | null,
    signal?: AbortSignal,
  ): Promise<CelticsPostReviewSaveOutcome> => {
    signal?.throwIfAborted();

    const draft = await dependencies.getDraft(draftId);
    if (draft === undefined)
      throw new Error("The saved Celtics draft was not found.");

    const rendered = await renderCelticsPost({ draft, photoPath }, signal);
    signal?.throwIfAborted();

    return dependencies.importForReview(
      draftId,
      rendered.png,
      expectedRevision,
    );
  };

  return { renderForReview };
};
