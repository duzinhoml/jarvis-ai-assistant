import { parseEditorData, editorFileDraftId } from "../editor-data";
const payload = () => ({
  kind: "jarvis-canva-scorecard", version: 1, templateId: "DAHd6Ub6LWo", draftId: "espn-123",
  sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-15T12:00:00.000Z",
  text: { gameId: "123", boston: "134", opponent: "103", nickname: "WIZARDS", date: "DEC 14, 2026", status: "FINAL" },
});
it("accepts the exported two-layer template payload", () => {
  expect(parseEditorData(payload()).text.boston).toBe("134");
});
it("rejects wrong templates, mixed identities, extra fields and invalid scores", () => {
  for (const invalid of [
    { ...payload(), templateId: "other-master" },
    { ...payload(), draftId: "espn-456" },
    { ...payload(), editUrl: "https://example.com" },
    { ...payload(), sourceUrl: "https://example.com" },
    { ...payload(), text: { ...payload().text, boston: "1000" } },
    { ...payload(), text: { ...payload().text, nickname: "<script>" } },
  ]) expect(() => parseEditorData(invalid)).toThrow();
});

it("accepts browser repeat-download suffixes without accepting unrelated files", () => {
  for (const name of ["espn-123-canva.json", "espn-123-canva (1).json", "espn-123-canva (12).json", "espn-123-canva 2.json", "2026-12-14-celtics-vs-wizards-espn-123-canva.json", "2026-12-14-celtics-vs-trail-blazers-espn-123-canva (1).json"])
    expect(editorFileDraftId(name)).toBe("espn-123");
  for (const name of [".env", "settings.json", "espn-123-canva.json.exe", "espn-123-canva (abc).json"])
    expect(editorFileDraftId(name)).toBeUndefined();
});
