import type {
  CelticsPostReview,
  CelticsPostReviewFile,
  CelticsPostReviewStatus,
} from "./reviewTypes.js";

export const isCelticsPostReviewStatus = (
  value: unknown,
): value is CelticsPostReviewStatus => {
  return (
    value === "awaiting_review" ||
    value === "approved" ||
    value === "needs_review"
  );
};

export const parseStoredCelticsPostReview = (
  input: unknown,
): CelticsPostReview | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  const parsedReview = input as Record<string, unknown>;

  if (
    typeof parsedReview.draftId !== "string" ||
    !parsedReview.draftId.match(/^espn-[0-9]+$/) ||
    typeof parsedReview.imageSha256 !== "string" ||
    !parsedReview.imageSha256.match(/^[a-f0-9]{64}$/) ||
    !isCelticsPostReviewStatus(parsedReview.status)
  ) {
    return null;
  }

  if (
    typeof parsedReview.caption !== "string" ||
    !parsedReview.caption.trim().length ||
    parsedReview.caption.length > 2200
  ) {
    return null;
  }

  if (
    typeof parsedReview.revision !== "string" ||
    !parsedReview.revision.match(/^[a-f0-9]{64}$/)
  ) {
    return null;
  }

  if (typeof parsedReview.updatedAt !== "string") return null;
  const timestamp = Date.parse(parsedReview.updatedAt);
  if (!Number.isFinite(timestamp)) return null;
  if (new Date(timestamp).toISOString() !== parsedReview.updatedAt) return null;

  if (
    parsedReview.sourceCaption !== undefined &&
    (typeof parsedReview.sourceCaption !== "string" ||
      !parsedReview.sourceCaption.trim() ||
      parsedReview.sourceCaption.length > 2200)
  )
    return null;
  return {
    draftId: parsedReview.draftId,
    imageSha256: parsedReview.imageSha256,
    caption: parsedReview.caption,
    ...(typeof parsedReview.sourceCaption === "string"
      ? { sourceCaption: parsedReview.sourceCaption }
      : {}),
    status: parsedReview.status,
    revision: parsedReview.revision,
    updatedAt: parsedReview.updatedAt,
  };
};

export const parseStoredCelticsPostReviewFile = (
  input: unknown,
): CelticsPostReviewFile | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  const parsedReviewFile = input as Record<string, unknown>;

  if (
    typeof parsedReviewFile.version !== "number" ||
    parsedReviewFile.version !== 1
  ) {
    return null;
  }

  if (!Array.isArray(parsedReviewFile.reviews)) return null;

  const postReviews: CelticsPostReview[] = [];
  const draftIds = new Set<string>();

  for (const review of parsedReviewFile.reviews) {
    const parsedPostReview = parseStoredCelticsPostReview(review);
    if (parsedPostReview === null || draftIds.has(parsedPostReview.draftId))
      return null;

    draftIds.add(parsedPostReview.draftId);
    postReviews.push(parsedPostReview);
  }

  return {
    version: 1,
    reviews: postReviews,
  };
};
