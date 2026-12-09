import { type MemoryFact, normalizeMemoryKey } from "./index.js";
import {
  type MemoryRetrievalResult,
  type MemoryRetrievalDecision,
} from "./types.js";

export const MAX_MEMORY_CONTEXT_FACTS = 10;
export const MAX_MEMORY_CONTEXT_CHARACTERS = 2000;

export const MEMORY_ATTRIBUTE_TOKENS = ["color", "name", "purpose"];

export const retrieveMemoryContext = (
  facts: MemoryFact[],
  request: string,
  previousRequest?: string,
): MemoryRetrievalResult => {
  const decisions: MemoryRetrievalDecision[] = [];

  const retrievalText = buildMemoryRetrievalText(request, previousRequest);

  const subjectMatchCandidates = facts
    .filter((fact) => {
      return getMemoryAttributeTokens(fact.key).length;
    })
    .map((fact) => {
      return getMatchedMemorySubjectTokens(fact.key, retrievalText);
    });

  const requestedAttributes = tokenizeMemoryText(request).filter((token) => {
    return MEMORY_ATTRIBUTE_TOKENS.includes(token);
  });

  const hasUnresolvedMemorySubject =
    hasMemoryPronounReference(request) &&
    requestedAttributes.length > 0 &&
    !subjectMatchCandidates.some((candidateTokens) => {
      return candidateTokens.length > 0;
    });

  const attributesWithExplicitSubjects = requestedAttributes.filter(
    (attribute) => {
      return facts.some((fact) => {
        return (
          getMemoryAttributeTokens(fact.key).includes(attribute) &&
          hasMemorySubjectMatch(fact.key, retrievalText)
        );
      });
    },
  );

  const scoredFacts = facts.map((fact) => {
    return { fact, score: scoreMemoryFact(fact, request, previousRequest) };
  });

  const relevantFacts = scoredFacts
    .filter((scoredFact) => {
      if (scoredFact.score <= 0) {
        decisions.push({
          key: scoredFact.fact.key,
          score: scoredFact.score,
          reason: "no_match",
        });

        return false;
      }

      if (
        hasUnresolvedMemorySubject &&
        getMemoryAttributeTokens(scoredFact.fact.key).length &&
        !matchesMemoryFactValue(scoredFact.fact, request)
      ) {
        decisions.push({
          key: scoredFact.fact.key,
          score: scoredFact.score,
          reason: "unresolved_subject",
        });
        return false;
      }

      const matchedSubjectTokens = getMatchedMemorySubjectTokens(
        scoredFact.fact.key,
        retrievalText,
      );

      const hasStrongerSubjectCandidate = subjectMatchCandidates.some(
        (candidateTokens) => {
          return isStrictTokenSubset(matchedSubjectTokens, candidateTokens);
        },
      );

      const hasUnmatchedSubjectToken = getMemorySubjectTokens(
        scoredFact.fact.key,
      ).some((subjectToken) => {
        return !matchedSubjectTokens.includes(subjectToken);
      });

      const hasMoreSpecificSubjectMatch = facts.some((otherFact) => {
        if (otherFact === scoredFact.fact) return false;

        const otherMatchedSubjectTokens = getMatchedMemorySubjectTokens(
          otherFact.key,
          retrievalText,
        );

        const sharesRequestedAttribute = getMemoryAttributeTokens(
          scoredFact.fact.key,
        ).some((attribute) => {
          if (
            requestedAttributes.includes(attribute) &&
            getMemoryAttributeTokens(otherFact.key).includes(attribute)
          )
            return true;
        });

        return (
          sharesRequestedAttribute &&
          isStrictTokenSubset(matchedSubjectTokens, otherMatchedSubjectTokens)
        );
      });

      const hasConflictingAttribute: boolean = getMemoryAttributeTokens(
        scoredFact.fact.key,
      ).some((attribute) => {
        return attributesWithExplicitSubjects.includes(attribute);
      });

      if (
        hasConflictingAttribute &&
        !hasMemorySubjectMatch(scoredFact.fact.key, retrievalText) &&
        !matchesMemoryFactValue(scoredFact.fact, request)
      ) {
        decisions.push({
          key: scoredFact.fact.key,
          score: scoredFact.score,
          reason: "subject_mismatch",
        });

        return false;
      }

      if (
        getMemoryAttributeTokens(scoredFact.fact.key).length &&
        hasStrongerSubjectCandidate &&
        hasUnmatchedSubjectToken &&
        !matchesMemoryFactValue(scoredFact.fact, request)
      ) {
        decisions.push({
          key: scoredFact.fact.key,
          score: scoredFact.score,
          reason: "weaker_subject_match",
        });

        return false;
      }

      if (
        hasMoreSpecificSubjectMatch &&
        !matchesMemoryFactValue(scoredFact.fact, request)
      ) {
        decisions.push({
          key: scoredFact.fact.key,
          score: scoredFact.score,
          reason: "weaker_subject_match",
        });

        return false;
      }

      return scoredFact.score > 0;
    })
    .sort((a, b) => b.score - a.score);

  const selectedFacts: MemoryFact[] = [];

  for (const scoredFact of relevantFacts) {
    const fact = scoredFact.fact;

    if (selectedFacts.length >= MAX_MEMORY_CONTEXT_FACTS) {
      decisions.push({
        key: fact.key,
        score: scoredFact.score,
        reason: "fact_limit",
      });

      continue;
    }

    const tempFacts = [...selectedFacts, fact];
    if (JSON.stringify(tempFacts).length <= MAX_MEMORY_CONTEXT_CHARACTERS) {
      selectedFacts.push(fact);
      decisions.push({
        key: fact.key,
        score: scoredFact.score,
        reason: "selected",
      });
    } else {
      decisions.push({
        key: fact.key,
        score: scoredFact.score,
        reason: "character_budget",
      });
    }
  }

  return { selectedFacts, decisions };
};

export const selectMemoryContextFacts = (
  facts: MemoryFact[],
  request: string,
  previousRequest?: string,
): MemoryFact[] => {
  return retrieveMemoryContext(facts, request, previousRequest).selectedFacts;
};

export const buildMemoryContext = (
  facts: MemoryFact[],
  request: string,
  previousRequest?: string,
): string | undefined => {
  const selectedFacts = selectMemoryContextFacts(
    facts,
    request,
    previousRequest,
  );
  if (!selectedFacts.length) return undefined;

  return JSON.stringify(selectedFacts);
};

export const tokenizeMemoryText = (input: string): string[] => {
  return input
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length)
    .map((token) => normalizeMemoryToken(token));
};

const ignoreTokens = [
  "a",
  "an",
  "and",
  "for",
  "in",
  "is",
  "my",
  "of",
  "the",
  "to",
  "with",
  "your",
];

export const isMemoryFactRelevant = (
  fact: MemoryFact,
  request: string,
): boolean => {
  const tokenizedKey = tokenizeMemoryText(fact.key);
  const tokenizedRequest = tokenizeMemoryText(request);

  const normalizedKey = normalizeMemoryKey(fact.key);
  if (normalizedKey === "learning_preference")
    return isLearningRequest(request);

  if (matchesMemoryFactValue(fact, request)) return true;

  return tokenizedKey.some((token) => {
    if (!ignoreTokens.includes(token)) {
      return tokenizedRequest.includes(token);
    }
  });
};

export const isLearningRequest = (request: string): boolean => {
  const tokens = tokenizeMemoryText(request);
  const joinedTokens = ` ${tokens.join(" ")} `;

  return (
    tokens.includes("explain") ||
    tokens.includes("teach") ||
    joinedTokens.includes(" help me understand ") ||
    joinedTokens.includes(" walk me through ") ||
    joinedTokens.includes(" help me build ")
  );
};

export const scoreMemoryFact = (
  fact: MemoryFact,
  request: string,
  previousRequest?: string,
): number => {
  if (normalizeMemoryKey(fact.key) === "learning_preference")
    return isLearningRequest(request) ? 1 : 0;

  const retrievalText = buildMemoryRetrievalText(request, previousRequest);

  if (!isMemoryFactRelevant(fact, retrievalText)) return 0;

  const tokenizedKey = getMemoryKeyTokens(fact.key);
  const tokenizedRequest = tokenizeMemoryText(request);
  const tokenizedRetrievalText = tokenizeMemoryText(retrievalText);

  let currentMatches: number = 0;
  let contextOnlyMatches: number = 0;
  const keyTokenSet = new Set(tokenizedKey);

  for (const keyToken of keyTokenSet) {
    if (tokenizedRequest.includes(keyToken)) currentMatches++;
    else if (tokenizedRetrievalText.includes(keyToken)) contextOnlyMatches++;
  }

  if (matchesMemoryFactValue(fact, request)) currentMatches++;
  else if (matchesMemoryFactValue(fact, retrievalText)) contextOnlyMatches++;

  return currentMatches + contextOnlyMatches / (contextOnlyMatches + 1);
};

export const normalizeMemoryToken = (token: string): string => {
  if (token === "colour" || token === "hue") token = "color";
  if (token === "favourite" || token === "preferred") token = "favorite";
  if (token === "rovers") token = "rover";
  if (token === "boats") token = "boat";

  return token;
};

export const isMemoryFollowUpRequest = (request: string): boolean => {
  const tokenizedRequest = `${tokenizeMemoryText(request).join(" ")} `;

  const acceptedPrefixes = [
    "what color is it ",
    "what about its ",
    "how about its ",
    "tell me more about it ",
    "what s its color ",
    "what is its color ",
    "what s its name ",
    "what is its name ",
    "what s its purpose ",
    "what is its purpose ",
  ];

  if (
    acceptedPrefixes.some((prefix) => {
      return tokenizedRequest.startsWith(prefix);
    })
  )
    return true;

  return false;
};

export const buildMemoryRetrievalText = (
  request: string,
  previousRequest?: string,
): string => {
  if (isMemoryFollowUpRequest(request) && previousRequest?.trim().length) {
    return `${request} ${previousRequest.slice(0, 500)}`;
  }

  return request;
};

export const containsMemoryPhrase = (
  request: string,
  phrase: string,
): boolean => {
  const tokenizedRequest = tokenizeMemoryText(request);
  const tokenizedPhrase = tokenizeMemoryText(phrase);

  if (!tokenizedPhrase.length) return false;

  for (let i = 0; i <= tokenizedRequest.length - tokenizedPhrase.length; ++i) {
    const matches = tokenizedPhrase.every((token, offset) => {
      return token === tokenizedRequest[i + offset];
    });

    if (matches) return true;
  }

  return false;
};

export const isMemoryValueMatchEligible = (fact: MemoryFact): boolean => {
  if (normalizeMemoryKey(fact.key) === "learning_preference") return false;

  const tokenizedFactValue = tokenizeMemoryText(fact.value);
  return tokenizedFactValue.length >= 2 && tokenizedFactValue.length <= 6;
};

export const matchesMemoryFactValue = (
  fact: MemoryFact,
  request: string,
): boolean => {
  return (
    isMemoryValueMatchEligible(fact) &&
    containsMemoryPhrase(request, fact.value)
  );
};

export const getMemoryKeyTokens = (key: string): string[] => {
  const tokens = tokenizeMemoryText(key);
  return tokens.filter((token) => {
    return !ignoreTokens.includes(token);
  });
};

export const getMemorySubjectTokens = (key: string): string[] => {
  const tokens = getMemoryKeyTokens(key);
  return tokens.filter((token) => {
    return !MEMORY_ATTRIBUTE_TOKENS.includes(token);
  });
};

export const hasMemorySubjectMatch = (
  key: string,
  request: string,
): boolean => {
  return getMatchedMemorySubjectTokens(key, request).length > 0;
};

export const getMemoryAttributeTokens = (key: string): string[] => {
  const tokens = getMemoryKeyTokens(key);
  return tokens.filter((token) => {
    return MEMORY_ATTRIBUTE_TOKENS.includes(token);
  });
};

export const getMatchedMemorySubjectTokens = (
  key: string,
  request: string,
): string[] => {
  const subjectTokens = getMemorySubjectTokens(key);
  const tokenizedRequest = tokenizeMemoryText(request);

  return subjectTokens.filter((token) => {
    return tokenizedRequest.includes(token);
  });
};

export const isStrictTokenSubset = (
  tokens: string[],
  otherTokens: string[],
): boolean => {
  const tokenSet = new Set(tokens);
  const otherTokenSet = new Set(otherTokens);

  return (
    tokenSet.size < otherTokenSet.size &&
    [...tokenSet].every((token) => {
      return otherTokenSet.has(token);
    })
  );
};

export const getNextMemorySubjectRequest = (
  request: string,
  currentSubjectRequest?: string,
): string | undefined => {
  if (isMemoryFollowUpRequest(request)) return currentSubjectRequest;

  const trimmedRequest = request.trim().slice(0, 500);
  return trimmedRequest.length ? trimmedRequest : undefined;
};

export const hasMemoryPronounReference = (request: string): boolean => {
  const pronouns = [
    "it",
    "its",
    "he",
    "him",
    "his",
    "she",
    "her",
    "hers",
    "they",
    "them",
    "their",
    "theirs",
  ];

  const tokenizedRequest = tokenizeMemoryText(request);
  return pronouns.some((pronoun) => {
    return tokenizedRequest.includes(pronoun);
  });
};

export const selectLearningPreference = (
  facts: MemoryFact[],
): MemoryFact | undefined => {
  return facts.find((fact) => {
    return normalizeMemoryKey(fact.key) === "learning_preference";
  });
};

export const buildLearningPreferenceContext = (
  facts: MemoryFact[],
): string | undefined => {
  const learningPreferenceFact = selectLearningPreference(facts);
  if (!learningPreferenceFact) return undefined;

  const serializedPreference = JSON.stringify([learningPreferenceFact]);

  return serializedPreference.length <= MAX_MEMORY_CONTEXT_CHARACTERS
    ? serializedPreference
    : undefined;
};
