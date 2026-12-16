import type { DesignEditing } from "@canva/design";
import { planTemplateChanges } from "../template-plan";
import type { EditorData } from "../editor-data";
const text = (value: string, left: number) => ({
  type: "text", locked: false, left, top: 1100, width: 286, rotation: 0,
  text: { readPlaintext: () => value, replaceText: jest.fn() },
});
const data = { text: { boston: "134", opponent: "103", nickname: "WIZARDS", date: "DEC 14, 2026" } } as EditorData;
const makePage = () => {
  const left1 = text("444", 180), left2 = text("444", 181);
  const right1 = text("444", 640), right2 = text("444", 641);
  const fields = [text("OPPONENT", 640), text("SEP 27, 2020", 400), text("FINAL", 400)];
  // Deliberately interleave teams: list position cannot identify them.
  const elements = [right1, left2, ...fields, right2, left1];
  const page = { type: "absolute", locked: false, dimensions: { width: 1080, height: 1350 }, elements: { toArray: () => elements } } as unknown as DesignEditing.Page;
  return { page, elements, left1, right1 };
};
it("assigns all four 444 layers by position without mutating during inspection", () => {
  const { page, elements } = makePage();
  const changes = planTemplateChanges(page, data);
  expect(changes).toHaveLength(6);
  expect(changes.filter(change => change.original === "444" && change.element.left < 540).map(change => change.value)).toEqual(["134", "134"]);
  expect(changes.filter(change => change.original === "444" && change.element.left >= 540).map(change => change.value)).toEqual(["103", "103"]);
  elements.forEach(element => expect(element.text.replaceText).not.toHaveBeenCalled());
});
it("rejects ambiguous, missing, locked or old 111 score layers", () => {
  for (const alter of [
    (p: ReturnType<typeof makePage>) => { p.left1.left = 500; },
    (p: ReturnType<typeof makePage>) => { p.elements.pop(); },
    (p: ReturnType<typeof makePage>) => { p.left1.locked = true; },
    (p: ReturnType<typeof makePage>) => { p.left1.text.readPlaintext = () => "111"; },
  ]) {
    const p = makePage(); alter(p);
    expect(() => planTemplateChanges(p.page, data)).toThrow();
    p.elements.forEach(element => expect(element.text.replaceText).not.toHaveBeenCalled());
  }
});

it("allows locked FINAL because it is never changed, but rejects a locked date", () => {
  const p = makePage();
  p.elements.find(element => element.text.readPlaintext() === "FINAL")!.locked = true;
  const changes = planTemplateChanges(p.page, data);
  expect(changes.some(change => change.original === "FINAL")).toBe(false);
  p.elements.find(element => element.text.readPlaintext() === "SEP 27, 2020")!.locked = true;
  expect(() => planTemplateChanges(p.page, data)).toThrow();
});
