import { parseStoredCelticsDraft } from "./draftValidation.js";
import type { CelticsDraftRun } from "./runTypes.js";

export const parseCelticsDraftRun = (
  input: unknown,
): CelticsDraftRun | undefined => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return undefined;

  const record = input as Record<string, unknown>;
  const statuses = ["running", "completed", "failed", "cancelled"];

  if (
    typeof record.id !== "string" ||
    !record.id.match(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )
  ) {
    return undefined;
  }

  if (typeof record.status !== "string" || !statuses.includes(record.status)) {
    return undefined;
  }

  if (record.message !== undefined && typeof record.message !== "string")
    return undefined;

  if (record.status !== "completed") {
    if (record.outcome !== undefined) return undefined;
    return structuredClone(record) as CelticsDraftRun;
  }

  const outcome = record.outcome as Record<string, unknown>;

  if (
    typeof outcome !== "object" ||
    outcome === null ||
    Array.isArray(outcome)
  ) {
    return undefined;
  }

  if (
    outcome.status !== "created" &&
    outcome.status !== "existing" &&
    outcome.status !== "source_changed" &&
    outcome.status !== "not_found" &&
    outcome.status !== "unverified"
  ) {
    return undefined;
  }

  if (
    outcome.status === "created" ||
    outcome.status === "existing" ||
    outcome.status === "source_changed"
  ) {
    if (parseStoredCelticsDraft(outcome.draft) === null) return undefined;
  } else if (outcome.draft !== undefined) return undefined;

  return structuredClone(record) as CelticsDraftRun;
};
