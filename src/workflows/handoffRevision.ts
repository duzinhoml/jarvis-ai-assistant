import { createHash } from "node:crypto";
import type { CodingSessionHandoff } from "./handoffTypes.js";

export const getHandoffRevision = (
  note: CodingSessionHandoff | null,
): string | null => {
  if (note === null) return null;

  const hash = createHash("sha256").update(
    JSON.stringify([note.content, note.updatedAt]),
  );

  return hash.digest("hex");
};

export const isHandoffRevision = (value: unknown): value is string | null => {
  if (value === null) return true;

  if (typeof value === "string") {
    return value.match(/^[a-f0-9]{64}$/) ? true : false;
  }

  return false;
};
