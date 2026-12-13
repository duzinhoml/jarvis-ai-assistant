import type {
  CodingSessionHandoff,
  CodingSessionHandoffFile,
} from "./handoffTypes.js";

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

export const parseHandoffSaveBody = (body: string): string | null => {
  try {
    const parsedBody: unknown = JSON.parse(body);
    if (
      typeof parsedBody !== "object" ||
      parsedBody === null ||
      Array.isArray(parsedBody)
    ) {
      return null;
    }

    if (
      Object.keys(parsedBody).some((key) => {
        return key !== "content";
      })
    ) {
      return null;
    }

    if (!("content" in parsedBody)) return null;

    return parseHandoffContent(parsedBody.content);
  } catch (error) {
    return null;
  }
};
