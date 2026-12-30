import { buildLegacyCelticsFinalScoreCaption } from "./caption.js";
import { parseCaptionContext } from "./captionContext.js";
import { isCanonicalIsoTimestamp } from "./dates.js";
import { buildCelticsFinalScoreDraft } from "./draft.js";
import type { CelticsDraftFile, CelticsFinalScoreDraft } from "./types.js";
import { parseStoredVerifiedCelticsGame } from "./gameValidation.js";
export {
  parseStoredFinalScoreTeam,
  parseStoredVerifiedCelticsGame,
} from "./gameValidation.js";

export const parseStoredCelticsDraft = (
  input: unknown,
  allowLegacySvg = false,
): CelticsFinalScoreDraft | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return (
        key !== "id" &&
        key !== "game" &&
        key !== "caption" &&
        key !== "captionContext" &&
        !(allowLegacySvg && key === "scorecardSvg") &&
        key !== "createdAt"
      );
    })
  ) {
    return null;
  }

  if (
    !("game" in input) ||
    !("createdAt" in input) ||
    !("id" in input) ||
    !("caption" in input)
  ) {
    return null;
  }

  const parsedGame = parseStoredVerifiedCelticsGame(input.game);
  if (parsedGame === null) return null;

  if (!isCanonicalIsoTimestamp(input.createdAt)) return null;

  const captionContext =
    "captionContext" in input
      ? parseCaptionContext(input.captionContext, parsedGame)
      : undefined;
  if (captionContext === null) return null;
  const expectedDraft = buildCelticsFinalScoreDraft(
    parsedGame,
    input.createdAt,
    captionContext,
  );
  if (expectedDraft === null) return null;

  if (
    input.id !== expectedDraft.id ||
    (input.caption !== expectedDraft.caption &&
      (captionContext !== undefined ||
        input.caption !== buildLegacyCelticsFinalScoreCaption(parsedGame)))
  ) {
    return null;
  }

  return { ...expectedDraft, caption: input.caption as string };
};

export const parseCelticsDraftFile = (
  input: unknown,
): CelticsDraftFile | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return key !== "version" && key !== "drafts";
    })
  ) {
    return null;
  }

  if (
    !("version" in input) ||
    (input.version !== 2 && input.version !== 3) ||
    !("drafts" in input) ||
    !Array.isArray(input.drafts)
  ) {
    return null;
  }

  const parsedDrafts: CelticsFinalScoreDraft[] = [];
  const ids = new Set<string>();

  for (const draft of input.drafts) {
    const parsedDraft = parseStoredCelticsDraft(draft, input.version === 2);
    if (parsedDraft === null) return null;

    if (ids.has(parsedDraft.id)) return null;
    ids.add(parsedDraft.id);
    parsedDrafts.push(parsedDraft);
  }

  return { version: 3, drafts: parsedDrafts };
};
