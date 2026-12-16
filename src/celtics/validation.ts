import type {
  CelticsFinalGameCandidate,
  FinalScoreCompetition,
  FinalScoreMatchup,
  FinalScoreTeam,
} from "./types.js";

export const parseScoreValue = (input: unknown): number | null => {
  if (typeof input === "number" && input >= 0 && Number.isSafeInteger(input))
    return input;

  if (typeof input === "string" && input.match(/^[0-9]+$/)) {
    const convertedInput = Number(input);
    if (convertedInput >= 0 && Number.isSafeInteger(convertedInput))
      return convertedInput;
  }

  return null;
};

export const parseEspnScore = (input: unknown): number | null => {
  if (typeof input === "number" || typeof input === "string")
    return parseScoreValue(input);

  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("value" in input) || !("displayValue" in input)) return null;

  const parsedValue = parseScoreValue(input.value);
  const parsedDisplayValue = parseScoreValue(input.displayValue);

  if (
    parsedValue === null ||
    parsedDisplayValue === null ||
    parsedValue !== parsedDisplayValue
  ) {
    return null;
  }

  return parsedValue;
};

export const parseEspnCompetitor = (input: unknown): FinalScoreTeam | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("team" in input) || !("score" in input)) return null;

  if (
    typeof input.team !== "object" ||
    input.team === null ||
    Array.isArray(input.team)
  ) {
    return null;
  }

  if (
    !("id" in input.team) ||
    !("displayName" in input.team) ||
    !("abbreviation" in input.team)
  ) {
    return null;
  }

  if (typeof input.team.id !== "string") return null;
  if (typeof input.team.displayName !== "string") return null;
  if (typeof input.team.abbreviation !== "string") return null;

  if (!input.team.id.match(/^[0-9]+$/)) return null;
  if (!input.team.displayName.trim().length) return null;
  if (!input.team.abbreviation.match(/^[A-Z]{2,4}$/)) return null;

  const parsedScore = parseEspnScore(input.score);
  if (parsedScore === null) return null;

  return {
    id: input.team.id,
    displayName: input.team.displayName.trim(),
    abbreviation: input.team.abbreviation,
    score: parsedScore,
  };
};

export const parseEspnMatchup = (input: unknown): FinalScoreMatchup | null => {
  if (!Array.isArray(input) || input.length !== 2) return null;

  let homeTeam: FinalScoreTeam | undefined;
  let awayTeam: FinalScoreTeam | undefined;

  for (const entry of input) {
    const team: unknown = entry;
    if (typeof team !== "object" || team === null) return null;

    const parsedTeam = parseEspnCompetitor(team);
    if (parsedTeam === null) return null;

    if (
      !("homeAway" in team) ||
      (team.homeAway !== "home" && team.homeAway !== "away")
    ) {
      return null;
    }

    if (team.homeAway === "home") {
      if (homeTeam !== undefined) return null;
      homeTeam = parsedTeam;
    } else {
      if (awayTeam !== undefined) return null;
      awayTeam = parsedTeam;
    }
  }

  if (homeTeam === undefined) return null;
  if (awayTeam === undefined) return null;

  if (homeTeam.id === awayTeam.id) return null;

  return { homeTeam, awayTeam };
};

export const isCelticsMatchup = (matchup: FinalScoreMatchup): boolean => {
  const homeHasBostonId = matchup.homeTeam.id === "2";
  const homeHasBostonAbbreviation = matchup.homeTeam.abbreviation === "BOS";
  const awayHasBostonId = matchup.awayTeam.id === "2";
  const awayHasBostonAbbreviation = matchup.awayTeam.abbreviation === "BOS";

  if (homeHasBostonId !== homeHasBostonAbbreviation) return false;
  if (awayHasBostonId !== awayHasBostonAbbreviation) return false;

  return homeHasBostonId !== awayHasBostonId;
};

export const isEspnFinalStatus = (input: unknown): boolean => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return false;

  if (!("type" in input)) return false;
  if (
    typeof input.type !== "object" ||
    input.type === null ||
    Array.isArray(input.type)
  ) {
    return false;
  }

  if (
    !("name" in input.type) ||
    !("state" in input.type) ||
    !("completed" in input.type)
  ) {
    return false;
  }

  return (
    input.type.name === "STATUS_FINAL" &&
    input.type.state === "post" &&
    input.type.completed === true
  );
};

export const parseEspnFinalCompetition = (
  input: unknown,
): FinalScoreCompetition | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("status" in input) || !("competitors" in input)) return null;

  if (!isEspnFinalStatus(input.status)) return null;

  const parsedCompetitors = parseEspnMatchup(input.competitors);
  if (parsedCompetitors === null) return null;

  if (!isCelticsMatchup(parsedCompetitors)) return null;
  if (parsedCompetitors.homeTeam.score === parsedCompetitors.awayTeam.score)
    return null;

  const overtimePeriods = parseEspnFinalOvertimePeriods(input.status);
  if (overtimePeriods === null) return null;

  return {
    homeTeam: parsedCompetitors.homeTeam,
    awayTeam: parsedCompetitors.awayTeam,
    overtimePeriods,
  };
};

export const parseEspnGameDate = (input: unknown): string | null => {
  if (
    typeof input !== "string" ||
    !input.match(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$/)
  ) {
    return null;
  }

  const convertedString = input.replace("Z", ":00.000Z");
  const date = new Date(convertedString);
  if (Number.isNaN(date.getTime())) return null;
  if (date.toISOString() !== convertedString) return null;

  return convertedString;
};

export const parseEspnFinalScheduleEvent = (
  input: unknown,
): CelticsFinalGameCandidate | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("id" in input) || !("date" in input) || !("competitions" in input))
    return null;

  if (typeof input.id !== "string" || !input.id.match(/^[0-9]+$/)) return null;

  const parsedDate = parseEspnGameDate(input.date);
  if (parsedDate === null) return null;

  if (!Array.isArray(input.competitions) || input.competitions.length !== 1)
    return null;

  const parsedCompetitions = parseEspnFinalCompetition(input.competitions[0]);
  if (parsedCompetitions === null) return null;

  return {
    gameId: input.id,
    startsAt: parsedDate,
    homeTeam: parsedCompetitions.homeTeam,
    awayTeam: parsedCompetitions.awayTeam,
    overtimePeriods: parsedCompetitions.overtimePeriods,
  };
};

export const readEspnCelticsScheduleEvents = (
  input: unknown,
): unknown[] | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("team" in input) || !("events" in input)) return null;
  if (
    typeof input.team !== "object" ||
    input.team === null ||
    Array.isArray(input.team)
  ) {
    return null;
  }

  if (!("id" in input.team) || !("abbreviation" in input.team)) return null;
  if (input.team.id !== "2" || input.team.abbreviation !== "BOS") return null;

  if (!Array.isArray(input.events)) return null;

  return [...input.events];
};

export const classifyEspnStatus = (
  input: unknown,
): "final" | "not_final" | "invalid" => {
  if (isEspnFinalStatus(input)) return "final";

  if (typeof input !== "object" || input === null || Array.isArray(input))
    return "invalid";

  if (!("type" in input)) return "invalid";
  if (
    typeof input.type !== "object" ||
    input.type === null ||
    Array.isArray(input.type)
  ) {
    return "invalid";
  }

  if (
    !("name" in input.type) ||
    !("state" in input.type) ||
    !("completed" in input.type)
  ) {
    return "invalid";
  }

  if (
    typeof input.type.name === "string" &&
    input.type.name !== "STATUS_FINAL" &&
    input.type.completed === false &&
    (input.type.state === "pre" || input.type.state === "in")
  ) {
    return "not_final";
  }

  return "invalid";
};

export const classifyEspnScheduleEvent = (
  input: unknown,
): "final" | "not_final" | "invalid" => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return "invalid";

  if (
    !("competitions" in input) ||
    !Array.isArray(input.competitions) ||
    input.competitions.length !== 1
  ) {
    return "invalid";
  }

  const entry: unknown = input.competitions[0];
  if (typeof entry !== "object" || entry === null || Array.isArray(entry))
    return "invalid";

  if (!("status" in entry)) return "invalid";

  return classifyEspnStatus(entry.status);
};

export const parseEspnFinalScoreboardEvent = (
  input: unknown,
): CelticsFinalGameCandidate | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!("status" in input)) return null;
  if (!isEspnFinalStatus(input.status)) return null;

  const eventOvertimePeriods = parseEspnFinalOvertimePeriods(input.status);
  if (eventOvertimePeriods === null) return null;

  const candidate = parseEspnFinalScheduleEvent(input);
  if (candidate === null) return null;

  return candidate.overtimePeriods === eventOvertimePeriods ? candidate : null;
};

export const parseEspnFinalOvertimePeriods = (
  input: unknown,
): number | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;

  if (!isEspnFinalStatus(input)) return null;

  if (
    !("period" in input) ||
    typeof input.period !== "number" ||
    !Number.isSafeInteger(input.period) ||
    input.period < 4
  ) {
    return null;
  }

  return input.period - 4;
};
