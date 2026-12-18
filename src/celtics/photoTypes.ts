export type CelticsPhotoCandidate = {
  id: string;
  postId: string;
  imageUrl: string;
  sourceUrl: string;
  postedAt: string;
  caption: string;
};

export type CelticsPhotoMatch = {
  photo: CelticsPhotoCandidate;
  gameId: string;
  opponentMentioned: boolean;
};

export type CelticsDecodedPhoto = {
  bytes: Uint8Array;
  contentType: "image/png";
  width: number;
  height: number;
};

export type CelticsPhotoPreview = {
  id: string;
  draftId: string;
  sourceUrl: string;
  postedAt: string;
  caption: string;
  width: number;
  height: number;
  opponentMentioned: boolean;
};

export type CelticsPhotoSuggestion = {
  id: string;
  draftId: string;
  sourceUrl: string;
  postedAt: string;
  caption: string;
  opponentMentioned: boolean;
};
