import type { MemoryFact } from "../../memory/types.js";

export type MemoryRetrievalCase = {
  name: string;
  facts: MemoryFact[];
  request: string;
  expectedKeys: string[];
};

// Synthetic fixtures only; these are never loaded from the user's fact store.
export const memoryRetrievalCases: MemoryRetrievalCase[] = [
  {
    name: "paraphrased color preference",
    facts: [
      { key: "favorite_color", value: "green" },
      { key: "code_editor", value: "Visual Studio Code" },
    ],
    request: "Suggest a theme using my preferred hue.",
    expectedKeys: ["favorite_color"],
  },
  {
    name: "named entity mentioned through a fact value",
    facts: [
      { key: "test_rover", value: "Amber Kite" },
      { key: "code_editor", value: "Visual Studio Code" },
    ],
    request: "Write a tagline for Amber Kite.",
    expectedKeys: ["test_rover"],
  },
  {
    name: "shared attribute on an unrelated subject",
    facts: [
      { key: "favorite_color", value: "green" },
      { key: "rover_color", value: "red" },
    ],
    request: "Use my rover's color in a tagline.",
    expectedKeys: ["rover_color"],
  },
  {
    name: "unrelated facts remain excluded",
    facts: [
      { key: "favorite_color", value: "green" },
      { key: "test_rover", value: "Amber Kite" },
    ],
    request: "Explain JavaScript promises.",
    expectedKeys: [],
  },
  {
    name: "existing teaching preference remains relevant",
    facts: [
      { key: "learning_preference", value: "Attempt an exercise before seeing solution code" },
      { key: "test_rover", value: "Amber Kite" },
    ],
    request: "Explain JavaScript promises.",
    expectedKeys: ["learning_preference"],
  },
];
