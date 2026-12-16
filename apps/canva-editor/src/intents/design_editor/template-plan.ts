import type { DesignEditing } from "@canva/design";
import type { EditorData } from "./editor-data";

export class TemplateValidationError extends Error {}
type Text = DesignEditing.TextElement;
const numberLabel = (value: number) => Number.isFinite(value) ? String(Math.round(value * 100) / 100) : "unavailable";
const scoreDetails = (texts: Text[]) => {
  const scores = texts.filter(element => /^(444|111)$/.test(element.text.readPlaintext()));
  return `Found ${scores.filter(element => element.text.readPlaintext() === "444").length} layers containing 444 and ${scores.filter(element => element.text.readPlaintext() === "111").length} containing 111. ` + scores.map((element, index) =>
    `Layer ${index + 1} (${element.text.readPlaintext()}): locked=${element.locked === true ? "yes" : "no"}, left=${numberLabel(element.left)}, top=${numberLabel(element.top)}, width=${numberLabel(element.width)}, rotation=${numberLabel(element.rotation)}.`
  ).join(" ");
};
export type TextChange = { element: Text; original: string; value: string };

// Use explicit page coordinates, never the order returned by Canva.
export const planTemplateChanges = (page: DesignEditing.Page, data: EditorData): TextChange[] => {
  if (page.type !== "absolute" || page.locked || page.dimensions?.width !== 1080 || page.dimensions.height !== 1350) {
    throw new TemplateValidationError("Expected an unlocked 1080 × 1350 page.");
  }
  const elements = page.elements.toArray();
  // Editable game fields must be top-level; coordinates inside groups are relative.
  for (const element of elements) {
    if (element.type === "group" && element.contents.toArray().some(child => child.type === "text" && /^(444|111|OPPONENT|SEP 27, 2020|FINAL)$/.test(child.text.readPlaintext()))) {
      throw new TemplateValidationError("Game fields must be ungrouped before filling. Nothing was changed.");
    }
  }
  const texts = elements.filter((element): element is Text => element.type === "text");
  const scores = texts.filter(element => element.text.readPlaintext() === "444");
  const fits = (element: Text) => !element.locked && Number.isFinite(element.left) && Number.isFinite(element.top)
    && Number.isFinite(element.width) && element.width > 0 && element.rotation === 0
    && element.top >= 950 && element.top <= 1200;
  if (scores.length !== 4 || scores.some(element => !fits(element)) || texts.some(element => element.text.readPlaintext() === "111")) {
    throw new TemplateValidationError("Expected four unlocked, unrotated 444 score layers with top between 950 and 1200. " + scoreDetails(texts) + " Nothing was changed.");
  }
  const left = scores.filter(element => element.left >= 0 && element.left + element.width <= 540);
  const right = scores.filter(element => element.left >= 540 && element.left + element.width <= 1080);
  if (left.length !== 2 || right.length !== 2) {
    throw new TemplateValidationError("Expected two score layers wholly on each side. " + scoreDetails(texts) + " Nothing was changed.");
  }
  const changes: TextChange[] = [
    ...left.map(element => ({ element, original: "444", value: data.text.boston })),
    ...right.map(element => ({ element, original: "444", value: data.text.opponent })),
  ];
  for (const [original, value] of [["OPPONENT", data.text.nickname], ["SEP 27, 2020", data.text.date], ["FINAL", "FINAL"]]) {
    const matches = texts.filter(element => element.text.readPlaintext() === original);
    if (matches.length !== 1 || (original !== "FINAL" && matches[0]!.locked)) throw new TemplateValidationError("Expected one editable opponent label and date, plus one FINAL field (which may be locked). Nothing was changed.");
    if (original !== value) changes.push({ element: matches[0]!, original: original!, value: value! });
  }
  return changes;
};
