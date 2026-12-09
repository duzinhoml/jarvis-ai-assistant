import {
  type MemoryFact,
  type MemoryFile,
  type MemoryCommand,
  type MemoryRetrievalReason,
  type MemoryRetrievalDecision,
  type MemoryRetrievalResult,
} from "./types.js";
import { isMemoryFact, isMemoryFile, isMemoryCommand } from "./validation.js";
import { normalizeMemoryKey } from "./keys.js";
import {
  findMemoryFact,
  upsertMemoryFact,
  removeMemoryFact,
} from "./operations.js";
import { loadMemoryFile, saveMemoryFile } from "./storage.js";
import {
  buildMemoryContext,
  selectMemoryContextFacts,
  retrieveMemoryContext,
  getNextMemorySubjectRequest,
  buildLearningPreferenceContext,
} from "./context.js";

export {
  type MemoryFact,
  type MemoryFile,
  type MemoryCommand,
  type MemoryRetrievalReason,
  type MemoryRetrievalDecision,
  type MemoryRetrievalResult,
  isMemoryFact,
  isMemoryFile,
  isMemoryCommand,
  normalizeMemoryKey,
  findMemoryFact,
  upsertMemoryFact,
  removeMemoryFact,
  loadMemoryFile,
  saveMemoryFile,
  buildMemoryContext,
  selectMemoryContextFacts,
  retrieveMemoryContext,
  getNextMemorySubjectRequest,
  buildLearningPreferenceContext,
};
