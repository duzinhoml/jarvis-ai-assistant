export const getEspnScoreboardDate = (startsAt: string): string | null => {
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime()) || startsAt !== date.toISOString())
    return null;

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const parts = formatter.formatToParts(date);

  const year = parts.find((part) => {
    return part.type === "year";
  });

  const month = parts.find((part) => {
    return part.type === "month";
  });

  const day = parts.find((part) => {
    return part.type === "day";
  });

  return year && month && day
    ? `${year.value}${month.value}${day.value}`
    : null;
};

export const isCanonicalIsoTimestamp = (value: unknown): value is string => {
  if (typeof value !== "string") return false;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;

  return date.toISOString() === value;
};
