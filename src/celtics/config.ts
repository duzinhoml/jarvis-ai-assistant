import { fileURLToPath } from "node:url";

export const celticsDraftFilePath = fileURLToPath(
  new URL("../../data/celtics-final-score-drafts.json", import.meta.url),
);

export const celticsPostReviewFilePath = fileURLToPath(
  new URL("../../data/celtics-post-reviews.json", import.meta.url),
);

export const celticsPostImageDirectory = fileURLToPath(
  new URL("../../data/celtics-post-images/", import.meta.url),
);

export const celticsRendererPythonPath = fileURLToPath(
  new URL("../../.venv/celtics-renderer/bin/python", import.meta.url),
);

export const celticsRendererWorkerPath = fileURLToPath(
  new URL("./renderer/render.py", import.meta.url),
);

export const celticsPhotoDecoderWorkerPath = fileURLToPath(
  new URL("./renderer/decode_photo.py", import.meta.url),
);
