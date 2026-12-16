import { CANVA_EDITOR_TEMPLATE_ID } from "./config.js";
import { buildCanvaGameText } from "./scorecard.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";

// Contains public game facts only. Never includes connection state or Canva edit URLs.
export const buildEditorData = (draft: CelticsFinalScoreDraft) => {
  const text = buildCanvaGameText(draft.game);
  if (draft.id !== `espn-${text.gameId}`) throw new Error("Draft identity mismatch.");
  return {
    kind: "jarvis-canva-scorecard", version: 1,
    templateId: CANVA_EDITOR_TEMPLATE_ID, draftId: draft.id,
    sourceUrl: `https://www.espn.com/nba/game/_/gameId/${text.gameId}`,
    verifiedAt: draft.game.verifiedAt, text,
  };
};
