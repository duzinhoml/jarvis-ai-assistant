export type EditorData = {
  kind: "jarvis-canva-scorecard"; version: 1; templateId: string; draftId: string;
  sourceUrl: string; verifiedAt: string;
  text: { gameId: string; boston: string; opponent: string; nickname: string; date: string; status: "FINAL" };
};
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));

// Format checks protect the editor; they do not authenticate a manually modified file.
export const parseEditorData = (input: unknown): EditorData => {
  const fail = () => { throw new Error("Choose an unchanged game-data JSON downloaded from JARVIS."); };
  if (!object(input) || !exactKeys(input, ["kind", "version", "templateId", "draftId", "sourceUrl", "verifiedAt", "text"])) return fail();
  if (input.kind !== "jarvis-canva-scorecard" || input.version !== 1 || input.templateId !== "DAHd6Ub6LWo") return fail();
  const text = input.text;
  if (!object(text) || !exactKeys(text, ["gameId", "boston", "opponent", "nickname", "date", "status"])) return fail();
  if (typeof text.gameId !== "string" || !/^[0-9]{1,20}$/.test(text.gameId) || input.draftId !== `espn-${text.gameId}` ||
    input.sourceUrl !== `https://www.espn.com/nba/game/_/gameId/${text.gameId}`) return fail();
  if ([text.boston, text.opponent].some(score => typeof score !== "string" || !/^(0|[1-9][0-9]{0,2})$/.test(score)) || text.boston === text.opponent) return fail();
  if (typeof text.nickname !== "string" || !/^[A-Z0-9][A-Z0-9 .'-]{0,39}$/.test(text.nickname) || text.status !== "FINAL") return fail();
  if (typeof text.date !== "string" || !/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) (?:[1-9]|[12][0-9]|3[01]), [0-9]{4}$/.test(text.date)) return fail();
  if (typeof input.verifiedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(input.verifiedAt) || !Number.isFinite(Date.parse(input.verifiedAt))) return fail();
  return input as unknown as EditorData;
};

// Chrome adds " (1)" and Safari may add " 2" to repeated downloads.
export const editorFileDraftId = (name: string): string | undefined => {
  const match = /^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}-celtics-vs-[a-z0-9]+(?:-[a-z0-9]+)*-)?espn-([0-9]+)-canva(?: \([1-9][0-9]*\)| [1-9][0-9]*)?\.json$/i.exec(name);
  return match ? `espn-${match[1]}` : undefined;
};
