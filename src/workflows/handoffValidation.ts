import type {
  CodingSessionHandoff,
  CodingSessionHandoffFile,
  CodingSessionHandoffSaveRequest,
} from "./handoffTypes.js";
import { isHandoffRevision } from "./handoffRevision.js";

export const parseHandoffContent = (content: unknown): string | null => {
  if (typeof content !== "string") return null;

  const normalizedContent = content.trim();
  if (!normalizedContent.length || normalizedContent.length > 2000) return null;
  return normalizedContent;
};

export const parseCodingSessionHandoff = (
  input: unknown,
): CodingSessionHandoff | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return key !== "content" && key !== "updatedAt";
    })
  ) {
    return null;
  }

  if (!("content" in input) || !("updatedAt" in input)) return null;

  const parsedContent = parseHandoffContent(input.content);
  if (parsedContent === null) return null;

  if (typeof input.updatedAt !== "string") return null;

  const date = new Date(input.updatedAt);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString() !== input.updatedAt) return null;

  return { content: parsedContent, updatedAt: date.toISOString() };
};

export const parseCodingSessionHandoffFile = (
  input: unknown,
): CodingSessionHandoffFile | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return key !== "version" && key !== "note";
    })
  ) {
    return null;
  }

  if (!("version" in input) || !("note" in input) || input.version !== 1)
    return null;

  if (input.note === null) return { version: 1, note: null };

  const parsedNote = parseCodingSessionHandoff(input.note);
  if (!parsedNote) return null;

  return { version: 1, note: parsedNote };
};

export const parseHandoffSaveBody = (
  body: string,
): CodingSessionHandoffSaveRequest | null => {
  try {
    const parsedBody: unknown = JSON.parse(body);
    const request = parseHandoffSaveRequest(parsedBody);

    return request;
  } catch (error) {
    return null;
  }
};

export const parseHandoffSaveRequest = (
  input: unknown,
): CodingSessionHandoffSaveRequest | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (
    Object.keys(input).some((key) => {
      return key !== "content" && key !== "expectedRevision";
    })
  ) {
    return null;
  }

  if (!("content" in input) || !("expectedRevision" in input)) return null;

  const validatedContent = parseHandoffContent(input.content);
  if (validatedContent === null) return null;

  if (!isHandoffRevision(input.expectedRevision)) return null;

  return {
    content: validatedContent,
    expectedRevision: input.expectedRevision,
  };
};
