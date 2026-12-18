import { parseStoredVerifiedCelticsGame } from "./gameValidation.js";
import { isCanonicalIsoTimestamp } from "./dates.js";
import type { CelticsPhotoCandidate, CelticsPhotoMatch } from "./photoTypes.js";
import type { VerifiedCelticsGame } from "./types.js";
import { getOpponentNickname } from "./teamNames.js";

const PHOTO_WINDOW_MS = 8 * 60 * 60 * 1000;

export const isPhotoWithinGameWindow = (
  photo: CelticsPhotoCandidate,
  game: VerifiedCelticsGame,
): boolean => {
  const verifiedGame = parseStoredVerifiedCelticsGame(game);

  if (verifiedGame === null || !isCanonicalIsoTimestamp(photo.postedAt))
    return false;

  const gameStartMs = Date.parse(verifiedGame.startsAt);
  const photoPostedMs = Date.parse(photo.postedAt);

  return (
    photoPostedMs >= gameStartMs &&
    photoPostedMs <= gameStartMs + PHOTO_WINDOW_MS
  );
};

const normalizePhotoCaption = (value: string): string => {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, " ")
    .trim();
};

export const captionMentionsOpponent = (
  photo: CelticsPhotoCandidate,
  game: VerifiedCelticsGame,
): boolean => {
  const verifiedGame = parseStoredVerifiedCelticsGame(game);
  if (verifiedGame === null) return false;

  const opponent =
    verifiedGame.homeTeam.id === "2"
      ? verifiedGame.awayTeam
      : verifiedGame.homeTeam;

  const opponentInfo = [
    opponent.displayName,
    getOpponentNickname(opponent.id, opponent.abbreviation),
    opponent.abbreviation,
  ];

  const normalizedCaption = normalizePhotoCaption(photo.caption);

  return opponentInfo.some((alias) => {
    const normalizedAlias = normalizePhotoCaption(alias);
    if (!normalizedAlias) return false;

    return ` ${normalizedCaption} `.includes(` ${normalizedAlias} `);
  });
};

export const matchPhotosToGame = (
  photos: CelticsPhotoCandidate[],
  game: VerifiedCelticsGame,
): CelticsPhotoMatch[] => {
  const verifiedGame = parseStoredVerifiedCelticsGame(game);
  if (verifiedGame === null) return [];

  const matches: CelticsPhotoMatch[] = [];
  const seen = new Set<string>();

  for (const photo of photos.slice(0, 40)) {
    if (seen.has(photo.id) || !isPhotoWithinGameWindow(photo, verifiedGame))
      continue;

    seen.add(photo.id);
    matches.push({
      photo,
      gameId: verifiedGame.gameId,
      opponentMentioned: captionMentionsOpponent(photo, verifiedGame),
    });
  }

  matches.sort((a, b) => {
    const aValue = Number(a.opponentMentioned);
    const bValue = Number(b.opponentMentioned);

    if (bValue - aValue !== 0) return bValue - aValue;
    return Date.parse(b.photo.postedAt) - Date.parse(a.photo.postedAt);
  });

  return matches;
};
