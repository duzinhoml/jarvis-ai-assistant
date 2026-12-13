import type { CodingSessionRequest } from "./runTypes.js";

export const parseCodingSessionRequest = (
  content: unknown,
): CodingSessionRequest | null => {
  if (
    typeof content !== "object" ||
    content === null ||
    Array.isArray(content)
  ) {
    return null;
  }

  if (
    Object.keys(content).some((key) => {
      return key !== "goal";
    })
  ) {
    return null;
  }

  if (!("goal" in content)) return {};
  if (typeof content.goal !== "string") return null;

  if (!content.goal.length) return {};

  const trimmedGoal = content.goal.trim();

  if (!trimmedGoal.length) return {};
  if (trimmedGoal.length > 300) return null;

  return { goal: trimmedGoal };
};

export const parseCodingSessionBody = (
  body: string,
): CodingSessionRequest | null => {
  if (!body.length) return {};

  try {
    const parsedBody: unknown = JSON.parse(body);
    return parseCodingSessionRequest(parsedBody);
  } catch (error) {
    return null;
  }
};
