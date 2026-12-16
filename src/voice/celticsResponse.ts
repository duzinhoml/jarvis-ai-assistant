import type { CelticsDraftClientOutcome } from "../celtics/runTypes.js";

export const buildCelticsDraftResponse = (
  outcome: CelticsDraftClientOutcome,
): string | undefined => {
  if (outcome.status === "cancelled") return undefined;
  if (outcome.status === "busy") {
    return "A Celtics draft request is already running, Sir. You can check its progress on the workflow page.";
  }
  if (outcome.status === "unavailable") {
    return "I couldn't confirm the Celtics draft result, Sir. Check the workflow page and saved drafts before trying again.";
  }

  if (outcome.run.status === "cancelled") return undefined;
  if (outcome.run.status !== "completed" || !outcome.run.outcome) {
    return "I couldn't confirm the Celtics draft result, Sir. Check the workflow page and saved drafts before trying again.";
  }

  if (outcome.run.outcome?.status === "created") {
    return "Your Celtics final-score draft is ready, Sir. Review the verified result, caption, and source on the workflow page, then prepare your Canva scorecard there. Nothing was published.";
  }
  if (outcome.run.outcome?.status === "existing") {
    return "That game's draft is already saved, Sir. You can review it on the workflow page. No duplicate was created.";
  }
  if (outcome.run.outcome?.status === "source_changed") {
    return "The source details have changed, Sir. I preserved the saved draft. Please review the source before using it.";
  }
  if (outcome.run.outcome?.status === "not_found") {
    return "I couldn't find a completed Celtics game within the past thirty days, Sir. No draft was created.";
  }
  if (outcome.run.outcome?.status === "unverified") {
    return "I couldn't verify the final score, Sir. No draft was created.";
  }
};
