import { buildCelticsFinalScoreDraft } from "./draft.js";
import { verifyLatestCelticsGame } from "./retrieve.js";
import type {
  CelticsDraftWorkflowDependencies,
  CelticsDraftWorkflowOutcome,
} from "./types.js";

export const draftLatestCelticsFinal = async (
  dependencies: CelticsDraftWorkflowDependencies,
  signal?: AbortSignal,
): Promise<CelticsDraftWorkflowOutcome> => {
  signal?.throwIfAborted();
  const outcome = await verifyLatestCelticsGame(
    dependencies.verification,
    signal,
  );
  signal?.throwIfAborted();

  if (outcome.status !== "verified") return outcome;

  const date = new Date(dependencies.verification.now());
  if (Number.isNaN(date.getTime())) return { status: "unverified" };

  const draft = buildCelticsFinalScoreDraft(
    outcome.game,
    date.toISOString(),
    outcome.captionContext,
  );
  if (draft === null) return { status: "unverified" };

  signal?.throwIfAborted();
  const saveOutcome = await dependencies.saveDraft(draft, signal);
  signal?.throwIfAborted();

  return saveOutcome;
};
