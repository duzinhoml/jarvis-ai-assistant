import { record, text, parseGamedayGame } from "./validation.js";
import type { GamedayGame, GamedayTeam } from "./types.js";
import { readEspnCelticsScheduleEvents } from "../validation.js";

const canonicalDate = (v: unknown): string | null => {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::[0-5]\d(?:\.\d{3})?)?Z$/.test(v)
  )
    return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 16) === v.slice(0, 16)
    ? d.toISOString()
    : null;
};
const scheduled = (v: unknown) =>
  record(v) &&
  record(v.type) &&
  v.type.name === "STATUS_SCHEDULED" &&
  v.type.state === "pre" &&
  v.type.completed === false;

export function easternScoreboardDate(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  return ["year", "month", "day"]
    .map((k) => parts.find((p) => p.type === k)!.value)
    .join("");
}

export function selectNextGameday(
  input: unknown,
  now: number,
): Record<string, any> | null {
  const events = readEspnCelticsScheduleEvents(input);
  if (!events || !Number.isFinite(now)) return null;
  const scheduledEvents = events.filter(
    (e): e is Record<string, any> =>
      record(e) &&
      Array.isArray(e.competitions) &&
      e.competitions.length === 1 &&
      scheduled(e.competitions[0]?.status),
  );
  if (scheduledEvents.some((e) => canonicalDate(e.date) === null)) return null;
  const upcoming = scheduledEvents.filter((e) => Date.parse(e.date) > now);
  upcoming.sort(
    (a, b) => Date.parse((a as any).date) - Date.parse((b as any).date),
  );
  if (!upcoming.length || !record(upcoming[0])) return null;
  if (
    upcoming.length > 1 &&
    Date.parse(upcoming[0]!.date) === Date.parse(upcoming[1]!.date)
  )
    return null;
  if (scheduledEvents.filter((e) => e.id === upcoming[0]!.id).length !== 1)
    return null;
  return upcoming[0];
}

function parseTeams(
  input: unknown,
  requireRecords: boolean,
): { homeTeam: GamedayTeam; awayTeam: GamedayTeam } | null {
  if (!Array.isArray(input) || input.length !== 2) return null;
  const teams = new Map<string, GamedayTeam>();
  for (const c of input) {
    if (
      !record(c) ||
      !record(c.team) ||
      !["home", "away"].includes(c.homeAway) ||
      teams.has(c.homeAway) ||
      typeof c.team.id !== "string" ||
      !/^\d+$/.test(c.team.id) ||
      !text(c.team.displayName) ||
      typeof c.team.abbreviation !== "string" ||
      !/^[A-Z]{2,4}$/.test(c.team.abbreviation)
    )
      return null;
    const totals = Array.isArray(c.records)
      ? c.records.filter((r: unknown) => record(r) && r.type === "total")
      : [];
    const summary = totals.length === 1 ? totals[0].summary : "";
    if (
      requireRecords &&
      (typeof summary !== "string" ||
        !/^(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})$/.test(summary))
    )
      return null;
    teams.set(c.homeAway, {
      id: c.team.id,
      displayName: c.team.displayName,
      abbreviation: c.team.abbreviation,
      record: requireRecords ? summary : "0-0",
    });
  }
  const homeTeam = teams.get("home"),
    awayTeam = teams.get("away");
  return homeTeam && awayTeam ? { homeTeam, awayTeam } : null;
}

export function verifyGameday(
  scheduleEvent: unknown,
  scoreboard: unknown,
  now: number,
): GamedayGame | null {
  if (
    !record(scheduleEvent) ||
    !record(scoreboard) ||
    !Array.isArray(scoreboard.events) ||
    typeof scheduleEvent.id !== "string" ||
    !/^\d+$/.test(scheduleEvent.id) ||
    !Array.isArray(scheduleEvent.competitions) ||
    scheduleEvent.competitions.length !== 1
  )
    return null;
  const matches = scoreboard.events.filter(
    (e: unknown) => record(e) && e.id === scheduleEvent.id,
  );
  if (matches.length !== 1) return null;
  const event = matches[0],
    s = scheduleEvent.competitions[0];
  if (
    !record(event) ||
    !record(s) ||
    !scheduled(s.status) ||
    !scheduled(event.status) ||
    !Array.isArray(event.competitions) ||
    event.competitions.length !== 1
  )
    return null;
  const c = event.competitions[0],
    startsAt = canonicalDate(scheduleEvent.date);
  if (
    !record(c) ||
    !startsAt ||
    startsAt !== canonicalDate(event.date) ||
    (c.date !== undefined && canonicalDate(c.date) !== startsAt) ||
    Date.parse(startsAt) <= now ||
    s.timeValid !== true ||
    c.timeValid !== true ||
    scheduleEvent.timeValid === false ||
    s.neutralSite !== false ||
    c.neutralSite !== false ||
    (c.status !== undefined && !scheduled(c.status))
  )
    return null;
  const a = parseTeams(s.competitors, false),
    b = parseTeams(c.competitors, true);
  if (!a || !b) return null;
  for (const side of ["homeTeam", "awayTeam"] as const) {
    if (
      a[side].id !== b[side].id ||
      a[side].abbreviation !== b[side].abbreviation ||
      a[side].displayName !== b[side].displayName
    )
      return null;
  }
  if (
    !record(s.venue) ||
    !record(c.venue) ||
    !text(s.venue.fullName) ||
    s.venue.fullName !== c.venue.fullName ||
    !record(s.venue.address) ||
    !record(c.venue.address) ||
    !text(c.venue.address.city) ||
    s.venue.address.city !== c.venue.address.city ||
    s.venue.address.state !== c.venue.address.state
  )
    return null;
  const region = c.venue.address.state ?? c.venue.address.country;
  if (
    !text(region, 60) ||
    !record(scheduleEvent.seasonType) ||
    ![1, 2, 3].includes(scheduleEvent.seasonType.type)
  )
    return null;
  const viewingOptions: string[] = [];
  for (const broadcast of Array.isArray(c.broadcasts) ? c.broadcasts : []) {
    if (!record(broadcast) || !Array.isArray(broadcast.names)) continue;
    for (const name of broadcast.names)
      if (
        text(name, 80) &&
        !viewingOptions.includes(name) &&
        viewingOptions.length < 12
      )
        viewingOptions.push(name);
  }
  return parseGamedayGame({
    provider: "espn",
    gameId: scheduleEvent.id,
    status: "scheduled",
    startsAt,
    ...b,
    venue: c.venue.fullName,
    location: `${c.venue.address.city}, ${region}`,
    seasonLabel: (
      { 1: "PRESEASON", 2: "REGULAR SEASON", 3: "PLAYOFFS" } as Record<
        number,
        string
      >
    )[scheduleEvent.seasonType.type],
    viewingOptions,
    sourceUrl: `https://www.espn.com/nba/game/_/gameId/${scheduleEvent.id}`,
    verifiedAt: new Date(now).toISOString(),
  });
}
