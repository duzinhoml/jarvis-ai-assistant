import type { GamedayDraft, GamedayGame, GamedayTeam } from "./types.js";

export const record = (v: unknown): v is Record<string, any> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const text = (v: unknown, max = 150): v is string =>
  typeof v === "string" &&
  v.trim() === v &&
  v.length > 0 &&
  v.length <= max &&
  !/[\x00-\x1f\x7f]/.test(v);
export const iso = (v: unknown): v is string =>
  typeof v === "string" &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v;

const team = (v: unknown): v is GamedayTeam =>
  record(v) &&
  typeof v.id === "string" &&
  /^\d+$/.test(v.id) &&
  text(v.displayName) &&
  typeof v.abbreviation === "string" &&
  /^[A-Z]{2,4}$/.test(v.abbreviation) &&
  typeof v.record === "string" &&
  /^(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})$/.test(v.record);

export function parseGamedayGame(v: unknown): GamedayGame | null {
  if (
    !record(v) ||
    v.provider !== "espn" ||
    v.status !== "scheduled" ||
    typeof v.gameId !== "string" ||
    !/^\d+$/.test(v.gameId) ||
    !iso(v.startsAt) ||
    !iso(v.verifiedAt) ||
    Date.parse(v.verifiedAt) >= Date.parse(v.startsAt) ||
    !team(v.homeTeam) ||
    !team(v.awayTeam) ||
    v.homeTeam.id === v.awayTeam.id ||
    Number(v.homeTeam.id === "2") + Number(v.awayTeam.id === "2") !== 1 ||
    (v.homeTeam.id === "2") !== (v.homeTeam.abbreviation === "BOS") ||
    (v.awayTeam.id === "2") !== (v.awayTeam.abbreviation === "BOS") ||
    !text(v.venue) ||
    !text(v.location) ||
    !text(v.seasonLabel, 40) ||
    (v.winStreak !== undefined &&
      (typeof v.winStreak !== "number" ||
        !Number.isSafeInteger(v.winStreak) ||
        v.winStreak < 0 ||
        v.winStreak > 1000)) ||
    (v.specialEvent !== undefined && v.specialEvent !== "NBA CUP") ||
    !Array.isArray(v.viewingOptions) ||
    v.viewingOptions.length > 12 ||
    !v.viewingOptions.every((x: unknown) => text(x, 80)) ||
    v.sourceUrl !== `https://www.espn.com/nba/game/_/gameId/${v.gameId}`
  )
    return null;
  return structuredClone(v) as GamedayGame;
}

export function parseGamedayDraft(v: unknown): GamedayDraft | null {
  if (
    !record(v) ||
    v.kind !== "gameday" ||
    typeof v.id !== "string" ||
    typeof v.revision !== "string" ||
    !/^[a-f0-9]{64}$/.test(v.revision) ||
    typeof v.caption !== "string" ||
    !v.caption.trim() ||
    v.caption.length > 2200 ||
    !iso(v.createdAt)
  )
    return null;
  const game = parseGamedayGame(v.game);
  if (!game || v.id !== `espn-${game.gameId}`) return null;
  return {
    kind: "gameday",
    id: v.id,
    revision: v.revision,
    game,
    caption: v.caption,
    createdAt: v.createdAt,
  };
}
