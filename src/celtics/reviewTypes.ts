export type CelticsPostReviewStatus =
  "awaiting_review" | "approved" | "needs_review";

export type CelticsPostReview = {
  draftId: string;
  imageSha256: string;
  caption: string;
  sourceCaption?: string;
  status: CelticsPostReviewStatus;
  revision: string;
  updatedAt: string;
};

export type CelticsPostReviewFile = {
  version: 1;
  reviews: CelticsPostReview[];
};
