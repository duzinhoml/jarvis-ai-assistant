import {
  loadCelticsPostImage,
  saveCelticsPostImage,
} from "./reviewImageStorage.js";
import {
  createCelticsPostReviewStore,
  type CelticsPostReviewDecisionOutcome,
  type CelticsPostReviewDecisionRequest,
  type CelticsPostReviewSaveOutcome,
} from "./reviewStore.js";
import type { CelticsFinalScoreDraft } from "./types.js";

export const createCelticsPostReviewService = (
  reviewFilePath: string,
  imageDirectory: string,
  getDraft: (
    draftId: string,
  ) => Promise<Pick<CelticsFinalScoreDraft, "id" | "caption"> | undefined>,
) => {
  const reviewStore = createCelticsPostReviewStore(reviewFilePath);

  const importForReview = async (
    draftId: string,
    bytes: Uint8Array,
    expectedRevision: string | null,
    expectedCaption?: string,
  ): Promise<CelticsPostReviewSaveOutcome> => {
    const draft = await getDraft(draftId);
    if (draft === undefined)
      throw new Error("The saved Celtics draft was not found.");

    if (expectedCaption !== undefined && draft.caption !== expectedCaption)
      throw new Error(
        "The game details changed while the post was being prepared.",
      );

    const saveOutcome = await saveCelticsPostImage(imageDirectory, bytes);

    const current = await reviewStore.getByDraftId(draftId);
    const preserveCaption =
      current?.revision === expectedRevision &&
      current?.sourceCaption === draft.caption;
    return reviewStore.saveForReview({
      draftId,
      imageSha256: saveOutcome.imageSha256,
      caption: preserveCaption ? current!.caption : draft.caption,
      ...(preserveCaption ? { sourceCaption: draft.caption } : {}),
      expectedRevision,
    });
  };

  const getImageForReview = async (
    draftId: string,
    imageSha256: string,
  ): Promise<Buffer | undefined> => {
    const review = await reviewStore.getByDraftId(draftId);
    if (review === undefined || review.imageSha256 !== imageSha256)
      return undefined;

    return loadCelticsPostImage(imageDirectory, imageSha256);
  };

  const decideReview = async (
    request: CelticsPostReviewDecisionRequest,
  ): Promise<CelticsPostReviewDecisionOutcome> => {
    const review = await reviewStore.getByDraftId(request.draftId);
    if (review === undefined) return { status: "not_found" };
    if (review.revision !== request.expectedRevision)
      return { status: "conflict", review };

    if (request.status === "approved") {
      const storedImage = await loadCelticsPostImage(
        imageDirectory,
        review.imageSha256,
      );

      if (storedImage === undefined) {
        throw new Error(
          "The saved post image is missing. Import the PNG again before approving.",
        );
      }
    }

    return await reviewStore.setStatusIfCurrent(request);
  };

  return {
    list: reviewStore.list,
    saveCaption: reviewStore.saveCaptionIfCurrent,
    getByDraftId: reviewStore.getByDraftId,
    importForReview,
    getImageForReview,
    decideReview,
  };
};
