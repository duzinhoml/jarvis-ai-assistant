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
