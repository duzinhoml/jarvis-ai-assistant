import type { WorkflowRun } from "../../workflows/runTypes.js";
import type { CelticsFinalScoreDraft } from "../../celtics/types.js";
import type { CelticsPostReview } from "../../celtics/reviewTypes.js";
import type { CelticsWatcherStatus } from "../../celtics/watcherTypes.js";
import type { CodingSessionHandoffSnapshot } from "../../workflows/handoffTypes.js";
import type {
  CelticsPhotoSuggestion,
  CelticsPhotoPreview,
} from "../../celtics/photoTypes.js";
export type {
  WorkflowRun,
  CelticsFinalScoreDraft as Draft,
  CelticsPostReview as Review,
  CelticsWatcherStatus as Watcher,
  CodingSessionHandoffSnapshot as Handoff,
  CelticsPhotoSuggestion as Suggestion,
  CelticsPhotoPreview as Preview,
};

export const draftId = /^espn-\d+$/;
const hash = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const record = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const validDate = (v: unknown) =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
const invalid = (): never => {
  throw new Error(
    "JARVIS returned an unexpected response. Refresh status before retrying.",
  );
};

export async function request(
  path: string,
  options: RequestInit = {},
  timeout = 15000,
) {
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(timeout)])
    : AbortSignal.timeout(timeout);
  return fetch(path, {
    ...options,
    signal,
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
  });
}
export async function json(
  path: string,
  options: RequestInit = {},
  timeout?: number,
): Promise<{ response: Response; data: any }> {
  const response = await request(path, options, timeout);
  return { response, data: await response.json() };
}
export const post = (body?: unknown): RequestInit => ({
  method: "POST",
  headers: {
    "x-jarvis-request": "workflow",
    "Content-Type": "application/json",
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
export function requireOK(response: Response) {
  if (!response.ok)
    throw new Error(
      "JARVIS could not complete the request. Check the connection and try again.",
    );
}
export function readRun(v: unknown): WorkflowRun | null {
  if (v === null) return null;
  if (
    !record(v) ||
    typeof v.id !== "string" ||
    !uuid.test(v.id) ||
    !["running", "completed", "failed", "cancelled"].includes(v.status) ||
    (v.message !== undefined && typeof v.message !== "string")
  )
    return invalid();
  if (
    v.result !== undefined &&
    (!record(v.result) ||
      !Array.isArray(v.result.steps) ||
      v.result.steps.some(
        (s: unknown) =>
          !record(s) ||
          typeof s.step !== "string" ||
          typeof s.message !== "string" ||
          !["completed", "failed", "cancelled", "skipped"].includes(s.status),
      ) ||
      (v.result.briefing !== undefined &&
        typeof v.result.briefing !== "string"))
  )
    return invalid();
  return v as WorkflowRun;
}
export function readHandoff(v: unknown): CodingSessionHandoffSnapshot {
  if (!record(v)) return invalid();
  if (v.note === null && v.revision === null)
    return { note: null, revision: null };
  if (
    !record(v.note) ||
    typeof v.note.content !== "string" ||
    v.note.content.length > 2000 ||
    !validDate(v.note.updatedAt) ||
    typeof v.revision !== "string" ||
    !hash.test(v.revision)
  )
    return invalid();
  return v as CodingSessionHandoffSnapshot;
}
export function readDraft(v: unknown): CelticsFinalScoreDraft {
  if (
    !record(v) ||
    typeof v.id !== "string" ||
    !draftId.test(v.id) ||
    typeof v.caption !== "string" ||
    !v.caption.trim() ||
    v.caption.length > 2200
  )
    return invalid();
  const g = v.game;
  if (
    !record(g) ||
    g.provider !== "espn" ||
    g.status !== "final" ||
    v.id !== `espn-${g.gameId}` ||
    !validDate(g.startsAt) ||
    !validDate(g.verifiedAt) ||
    g.sourceUrl !== `https://www.espn.com/nba/game/_/gameId/${g.gameId}`
  )
    return invalid();
  const teams = [g.homeTeam, g.awayTeam];
  if (
    teams.some(
      (t) =>
        !record(t) ||
        typeof t.displayName !== "string" ||
        !t.displayName ||
        !Number.isInteger(t.score) ||
        t.score < 0,
    ) ||
    teams.filter((t) => t.id === "2").length !== 1
  )
    return invalid();
  return v as CelticsFinalScoreDraft;
}
export function readDrafts(v: unknown): CelticsFinalScoreDraft[] {
  if (!Array.isArray(v)) return invalid();
  const games = v
    .map(readDraft)
    .sort((a, b) => Date.parse(b.game.startsAt) - Date.parse(a.game.startsAt));
  if (new Set(games.map((g) => g.id)).size !== games.length) return invalid();
  return games;
}
export function readReview(v: unknown, id: string): CelticsPostReview | null {
  if (v === null) return null;
  if (
    !record(v) ||
    v.draftId !== id ||
    !hash.test(v.imageSha256) ||
    !hash.test(v.revision) ||
    !["awaiting_review", "approved", "needs_review"].includes(v.status) ||
    typeof v.caption !== "string" ||
    !v.caption.trim() ||
    v.caption.length > 2200 ||
    !validDate(v.updatedAt)
  )
    return invalid();
  return v as CelticsPostReview;
}
export function readWatcher(v: unknown): CelticsWatcherStatus {
  if (
    !record(v) ||
    typeof v.enabled !== "boolean" ||
    typeof v.checking !== "boolean" ||
    (v.lastCheckedAt !== null && !validDate(v.lastCheckedAt)) ||
    (v.readyDraftId !== null &&
      (typeof v.readyDraftId !== "string" || !draftId.test(v.readyDraftId))) ||
    typeof v.message !== "string" ||
    v.message.length > 2000
  )
    return invalid();
  return v as CelticsWatcherStatus;
}
export function readSuggestion(v: unknown, id: string): CelticsPhotoSuggestion {
  if (
    !record(v) ||
    typeof v.id !== "string" ||
    !/^\d+$/.test(v.id) ||
    v.draftId !== id ||
    typeof v.sourceUrl !== "string" ||
    !/^https:\/\/www\.instagram\.com\/p\/[A-Za-z0-9_-]+\/$/.test(v.sourceUrl) ||
    !validDate(v.postedAt) ||
    typeof v.caption !== "string" ||
    v.caption.length > 10000 ||
    typeof v.opponentMentioned !== "boolean"
  )
    return invalid();
  return v as CelticsPhotoSuggestion;
}
export function readPreview(v: unknown, id: string): CelticsPhotoPreview {
  if (!record(v) || typeof v.id !== "string" || !uuid.test(v.id))
    return invalid();
  readSuggestion({ ...v, id: "0" }, id);
  if (
    !Number.isInteger(v.width) ||
    !Number.isInteger(v.height) ||
    v.width < 1 ||
    v.height < 1 ||
    v.width > 16384 ||
    v.height > 16384 ||
    v.width * v.height > 40000000
  )
    return invalid();
  return v as CelticsPhotoPreview;
}
export async function imageBlob(
  path: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await request(path, signal ? { signal } : {});
  requireOK(response);
  if (
    response.headers.get("content-type")?.split(";")[0]?.trim() !== "image/png"
  )
    return invalid();
  const blob = await response.blob();
  if (!blob.size || blob.size > 10485760) return invalid();
  return blob;
}
export async function imageURL(
  blob: Blob,
  width?: number,
  height?: number,
): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (
      (width !== undefined && img.naturalWidth !== width) ||
      (height !== undefined && img.naturalHeight !== height) ||
      img.naturalWidth > 16384 ||
      img.naturalHeight > 16384 ||
      img.naturalWidth * img.naturalHeight > 40000000
    )
      return invalid();
    return url;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}
export const gameDate = (value: string) =>
  new Date(value).toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export function gameLabel(d: CelticsFinalScoreDraft) {
  const b = d.game.homeTeam.id === "2" ? d.game.homeTeam : d.game.awayTeam;
  const o = d.game.homeTeam.id === "2" ? d.game.awayTeam : d.game.homeTeam;
  return `${gameDate(d.game.startsAt)} · Celtics ${b.score} — ${o.displayName} ${o.score}`;
}
