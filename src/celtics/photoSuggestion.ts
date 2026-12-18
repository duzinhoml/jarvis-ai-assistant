import type {
  CelticsPhotoMatch,
  CelticsPhotoSuggestion,
} from "./photoTypes.js";

export const createCelticsPhotoSuggestion = (
  draftId: string,
  match: CelticsPhotoMatch,
): CelticsPhotoSuggestion => {
  return {
    id: match.photo.id,
    draftId,
    sourceUrl: match.photo.sourceUrl,
    postedAt: match.photo.postedAt,
    caption: match.photo.caption,
    opponentMentioned: match.opponentMentioned,
  };
};
