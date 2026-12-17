import type { CelticsFinalScoreDraft } from "./types.js";

export type CelticsRenderInput = {
  draft: CelticsFinalScoreDraft;
  photoPath: string;
};

export type CelticsRenderOutput = {
  png: Uint8Array;
};
