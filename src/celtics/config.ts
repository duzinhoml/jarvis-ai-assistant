import { fileURLToPath } from "node:url";

export const celticsDraftFilePath = fileURLToPath(
  new URL("../../data/celtics-final-score-drafts.json", import.meta.url),
);
