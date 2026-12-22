export const fetchCelticsSchedule = async (
  signal?: AbortSignal,
): Promise<unknown> => {
  const timeoutSignal = AbortSignal.timeout(10000);

  const matchedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  const response = await fetch(
    "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/2/schedule",
    {
      signal: matchedSignal,
    },
  );

  if (!response.ok)
    throw new Error("The Celtics schedule source is unavailable.");

  const data: unknown = await response.json();

  return data;
};

export const fetchEspnScoreboard = async (
  date: string,
  signal?: AbortSignal,
): Promise<unknown> => {
  if (!date.match(/^[0-9]{8}$/))
    throw new Error("The scoreboard date must use YYYYMMDD.");

  const url = new URL(
    "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
  );
  url.searchParams.set("dates", date);

  const timeoutSignal = AbortSignal.timeout(10000);

  const matchedSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  const response = await fetch(url, {
    signal: matchedSignal,
  });

  if (!response.ok)
    throw new Error("The Celtics scoreboard source is unavailable.");

  const data: unknown = await response.json();

  return data;
};

/** Historical schedules are separate from the live Final Score/Gameday fetch. */
export const fetchCelticsSeasonSchedule = async (
  season: number,
  seasonType: number,
  signal?: AbortSignal,
): Promise<unknown> => {
  if (!Number.isInteger(season) || season < 2000 || season > 2200 || ![1, 2, 3].includes(seasonType))
    throw new Error("Invalid Celtics history season.");
  const url = new URL("https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/2/schedule");
  url.searchParams.set("season", String(season));
  url.searchParams.set("seasontype", String(seasonType));
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("The Celtics history source is unavailable.");
  return response.json();
};
