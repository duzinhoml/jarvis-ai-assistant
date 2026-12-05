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
  const eligibleQuestion: boolean =
    hasQuestionOpening(input) &&
    !hasPersonalReference(input) &&
    !hasStoredMemoryReference(input) &&
    !hasCurrentStatusReference(input);

  return (
    (hasConversationalOpening(input) || eligibleQuestion) &&
    !hasRoutingAction(input) &&
    !hasRoutingSubject(input)
  );
};

export const hasPersonalReference = (input: string): boolean => {
  return /\b(?:my|mine|me|our|ours|us|your|yours|you|i)\b/i.test(input);
};

export const hasQuestionOpening = (input: string): boolean => {
  const normalizedInput = input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/’/g, "'");
  return /^(how\s+does|how\s+do|how\s+is|how's|what\s+is|what's)\s+\S/i.test(
    normalizedInput,
  );
};

export const hasStoredMemoryReference = (input: string): boolean => {
  return /\b(?:saved|stored|remembered|fact|facts|preference|preferences|profile|profiles)\b/i.test(
    input,
  );
};

export const hasCurrentStatusReference = (input: string): boolean => {
  return /\b(?:now|today|current|currently|clock|day|charge|charged|power|level)\b/i.test(
    input,
  );
};
