import { type LocalCommand } from "./router.js";

const directCommands = new Map<string, LocalCommand>([
  ["what time is it", "GET_TIME"],
  ["what's the time", "GET_TIME"],
  ["what date is it", "GET_DATE"],
  ["what's the date", "GET_DATE"],
  ["what's my battery level", "GET_BATTERY"],
  ["what is my battery level", "GET_BATTERY"],
  ["what's my battery percentage", "GET_BATTERY"],
  ["what is my battery percentage", "GET_BATTERY"],
  ["open safari", "OPEN_SAFARI"],
  ["launch safari", "OPEN_SAFARI"],
  ["open chrome", "OPEN_CHROME"],
  ["launch chrome", "OPEN_CHROME"],
  ["open google chrome", "OPEN_CHROME"],
  ["launch google chrome", "OPEN_CHROME"],
  ["open finder", "OPEN_FINDER"],
  ["launch finder", "OPEN_FINDER"],
  ["open visual studio code", "OPEN_VSCODE"],
  ["launch visual studio code", "OPEN_VSCODE"],
  ["open vs code", "OPEN_VSCODE"],
  ["launch vs code", "OPEN_VSCODE"],
  ["pause apple music", "PAUSE_MUSIC"],
  ["resume apple music", "RESUME_MUSIC"],
  ["open study music", "OPEN_STUDY_MUSIC"],
  ["play study music", "OPEN_STUDY_MUSIC"],
  ["prepare my coding session", "PREPARE_CODING_SESSION"],
  ["draft a celtics final score post", "DRAFT_CELTICS_FINAL_SCORE"],
  ["draft a celtics final-score post", "DRAFT_CELTICS_FINAL_SCORE"],
]);

export const matchDirectCommand = (input: string): LocalCommand | null => {
  const normalizedInput = input
    .trim()
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/, "")
    .trim();

  return directCommands.get(normalizedInput) ?? null;
};
