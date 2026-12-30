import {
  derivePregameWinStreak,
  specialCaptionEvent,
  validStreak,
} from "../captionContext.js";
import { mkdir, readFile, rename, writeFile, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fetchCelticsSchedule, fetchEspnScoreboard } from "../source.js";
import { getOpponentNickname } from "../teamNames.js";
import { parseGamedayDraft, record } from "./validation.js";
import {
  easternScoreboardDate,
  selectNextGameday,
  verifyGameday,
} from "./verification.js";
import type { GamedayDraft, GamedayGame, GamedayOutcome } from "./types.js";

export function buildGamedayCaption(game: GamedayGame): string {
  const home = game.homeTeam.id === "2",
    b = home ? game.homeTeam : game.awayTeam,
    o = home ? game.awayTeam : game.homeTeam;
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(game.startsAt));
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(game.startsAt));
  const opponentNickname = getOpponentNickname(o.id, o.abbreviation);
  const winStreak = game.winStreak;
  const streaking = validStreak(winStreak) && winStreak >= 3;
  const storyline = streaking
    ? `Boston takes a ${winStreak}-game win streak ${home ? "back home" : "on the road"} tonight.`
    : home
      ? "Back on the parquet tonight."
      : "Boston is back on the road tonight.";
  const question = streaking
    ? `Can the C's make it ${winStreak + 1} straight?`
    : "Who's taking this one?";
  const special =
    game.specialEvent ??
    (/\b(?:playoffs?|nba cup|finals)\b/i.test(game.seasonLabel)
      ? game.seasonLabel
      : undefined);
  const details = [
    special,
    `🏀 ${date}`,
    `📍 ${game.venue} · ${game.location}`,
    `🕤 Tipoff: ${time} ET`,
    game.viewingOptions.length
      ? `📺 ${game.viewingOptions.join(", ")}`
      : undefined,
  ]
    .filter((line): line is string => !!line)
    .join("\n");
  return [
    `GAMEDAY ☘️ | Celtics (${b.record}) ${home ? "VS" : "AT"} ${opponentNickname} (${o.record})`,
    storyline,
    details,
    question,
    "#DifferentHere #Celtics #BleedGreen",
  ].join("\n\n");
}

export const createGamedayService = (
  filePath: string,
  dependencies = {
    fetchSchedule: fetchCelticsSchedule,
    fetchScoreboard: fetchEspnScoreboard,
    now: Date.now,
  },
) => {
  let queue: Promise<void> = Promise.resolve();
  const load = async (): Promise<GamedayDraft[]> => {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      if (record(error) && error.code === "ENOENT") return [];
      throw error;
    }
    if (
      !record(raw) ||
      raw.version !== 1 ||
      !Array.isArray(raw.drafts) ||
      raw.drafts.length > 200
    )
      throw new Error("Saved Gameday drafts have an invalid format.");
    const drafts = raw.drafts.map(parseGamedayDraft);
    if (
      drafts.some((d) => !d) ||
      new Set(drafts.map((d) => d!.id)).size !== drafts.length
    )
      throw new Error("Saved Gameday drafts have an invalid format.");
    return drafts as GamedayDraft[];
  };
  const list = async () => {
    await queue;
    return (await load()).sort(
      (a, b) => Date.parse(b.game.startsAt) - Date.parse(a.game.startsAt),
    );
  };
  const getById = async (id: string) => (await list()).find((d) => d.id === id);
  const verify = async (signal?: AbortSignal): Promise<GamedayOutcome> => {
    signal?.throwIfAborted();
    const schedule = await dependencies.fetchSchedule(signal);
    signal?.throwIfAborted();
    const candidate = selectNextGameday(schedule, dependencies.now());
    if (!candidate) return { status: "not_found" };
    const scoreboard = await dependencies.fetchScoreboard(
      easternScoreboardDate(candidate.date),
      signal,
    );
    signal?.throwIfAborted();
    const game = verifyGameday(candidate, scoreboard, dependencies.now());
    if (!game) return { status: "unverified" };
    const winStreak = derivePregameWinStreak(
      schedule,
      game.gameId,
      dependencies.now(),
    );
    if (winStreak !== undefined) game.winStreak = winStreak;
    const boardEvent =
      record(scoreboard) && Array.isArray(scoreboard.events)
        ? scoreboard.events.find(
            (e: unknown) => record(e) && e.id === game.gameId,
          )
        : undefined;
    const specialEvent = specialCaptionEvent(candidate, boardEvent);
    if (specialEvent) game.specialEvent = specialEvent;
    const { verifiedAt: _, ...facts } = game;
    const revision = createHash("sha256")
      .update(JSON.stringify(facts))
      .digest("hex");
    const operation = queue.then(async (): Promise<GamedayOutcome> => {
      signal?.throwIfAborted();
      const drafts = await load(),
        id = `espn-${game.gameId}`,
        old = drafts.find((d) => d.id === id);
      const draft: GamedayDraft = {
        kind: "gameday",
        id,
        revision,
        game,
        caption: buildGamedayCaption(game),
        createdAt: old?.createdAt ?? game.verifiedAt,
      };
      const next = drafts
        .filter((d) => d.id !== id)
        .concat(draft)
        .slice(-200);
      await mkdir(dirname(filePath), { recursive: true });
      const temporary = join(dirname(filePath), `gameday-${randomUUID()}.tmp`);
      try {
        await writeFile(
          temporary,
          JSON.stringify({ version: 1, drafts: next }),
          { mode: 0o600, flag: "wx" },
        );
        signal?.throwIfAborted();
        await rename(temporary, filePath);
      } finally {
        await unlink(temporary).catch(() => undefined);
      }
      return { status: "verified", draft: structuredClone(draft) };
    });
    queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };
  const confirm = async (
    id: string,
    revision: string,
    signal?: AbortSignal,
  ) => {
    const outcome = await verify(signal);
    if (outcome.status !== "verified" || outcome.draft.id !== id)
      return { status: "unverified" } as const;
    if (outcome.draft.revision !== revision)
      return { status: "changed", draft: outcome.draft } as const;
    return { status: "current", draft: outcome.draft } as const;
  };
  return { list, getById, verify, confirm };
};
