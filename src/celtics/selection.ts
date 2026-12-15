import type {
  CelticsFinalGameCandidate,
  CelticsScheduleSelection,
} from "./types.js";
import {
  classifyEspnScheduleEvent,
  parseEspnFinalScheduleEvent,
  parseEspnFinalScoreboardEvent,
  readEspnCelticsScheduleEvents,
} from "./validation.js";

export const selectLatestCelticsFinal = (
  input: unknown,
  nowMs: number,
): CelticsScheduleSelection => {
  if (!Number.isFinite(nowMs)) return { status: "invalid" };

  const events = readEspnCelticsScheduleEvents(input);
  if (events === null) return { status: "invalid" };

  let latest: CelticsFinalGameCandidate | undefined;
  const cutoffMs = nowMs - 2_592_000_000;

  const seenFinalGameIds = new Set<string>();

  for (const event of events) {
    const eventResult = classifyEspnScheduleEvent(event);

    if (eventResult === "invalid") return { status: "invalid" };
    if (eventResult === "not_final") continue;
    if (eventResult === "final") {
      const parsedEvent = parseEspnFinalScheduleEvent(event);
      if (parsedEvent === null) return { status: "invalid" };

      if (seenFinalGameIds.has(parsedEvent.gameId))
        return { status: "invalid" };
      else seenFinalGameIds.add(parsedEvent.gameId);

      const parsedTime = Date.parse(parsedEvent.startsAt);
      if (parsedTime > nowMs) return { status: "invalid" };
      if (parsedTime < cutoffMs) continue;

      if (latest === undefined) latest = parsedEvent;
      else {
        if (latest.startsAt === parsedEvent.startsAt)
          return { status: "invalid" };

        if (parsedEvent.startsAt > latest.startsAt) latest = parsedEvent;
      }
    }
  }

  if (latest) return { status: "found", game: latest };
  else return { status: "not_found" };
};

export const findEspnScoreboardCandidate = (
  input: unknown,
  gameId: string,
): CelticsFinalGameCandidate | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("events" in input) || !Array.isArray(input.events)) return null;

  let count: number = 0;
  let matchingEvent: unknown = undefined;

  for (const entry of input.events) {
    const event: unknown = entry;

    if (typeof event !== "object" || event === null || Array.isArray(event))
      return null;

    if (!("id" in event) || typeof event.id !== "string") return null;

    if (event.id === gameId) {
      count++;
      matchingEvent = event;
      if (count > 1) return null;
    }
  }

  if (count !== 1) return null;

  return parseEspnFinalScoreboardEvent(matchingEvent);
};
