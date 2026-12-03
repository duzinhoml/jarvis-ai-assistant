export const hasConversationalOpening = (input: string): boolean => {
  const normalizedInput = input.trim().toLowerCase().replace(/\s+/g, " ");
  return /^(?:explain|define|describe|teach\s+me|help\s+me\s+understand|walk\s+me\s+through)\s+\S/.test(
    normalizedInput,
  );
};

export const hasRoutingAction = (input: string): boolean => {
  return /\b(?:open|launch|play|pause|resume|remember|save|store|update|forget|clear|delete|erase)\b/i.test(
    input,
  );
};

export const hasRoutingSubject = (input: string): boolean => {
  return /\b(?:time|date|battery|charging|history|safari|chrome|finder|music|visual\s+studio\s+code|vs\s+code)\b/i.test(
    input,
  );
};

export const canRouteConversation = (input: string): boolean => {
  return (
    hasConversationalOpening(input) &&
    !hasRoutingAction(input) &&
    !hasRoutingSubject(input)
  );
};
