export type MemoryFact = {
  key: string;
  value: string;
};

export type MemoryFile = {
  version: 1;
  facts: MemoryFact[];
};

export type MemoryCommand =
  | { action: "remember"; fact: MemoryFact }
  | { action: "recall"; key: string }
  | { action: "forget"; key: string }
  | { action: "list" };

export type MemoryRetrievalReason =
  | "selected"
  | "no_match"
  | "weaker_subject_match"
  | "subject_mismatch"
  | "fact_limit"
  | "character_budget"
  | "unresolved_subject";

export type MemoryRetrievalDecision = {
  key: string;
  score: number;
  reason: MemoryRetrievalReason;
};

export type MemoryRetrievalResult = {
  selectedFacts: MemoryFact[];
  decisions: MemoryRetrievalDecision[];
};
