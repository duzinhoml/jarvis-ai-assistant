import type { FetchInstagramPhotoWindow } from "../../instagram/photoHistory.js";
import type {
  CelticsPhotoCandidate,
  CelticsPhotoMatch,
} from "../photoTypes.js";
import type { CelticsPhotoServiceOutcome } from "../photoService.js";
import type { VerifiedCelticsGame } from "../types.js";
import { matchPhotosToGame } from "../photoMatching.js";
import {
  findPreviousMeeting,
  type PreviousMeetingOutcome,
} from "./previousMeeting.js";
import type { GamedayDraft } from "./types.js";
export type PreviousMeetingSummary = {
  gameId: string;
  startsAt: string;
  sourceUrl: string;
  opponent: string;
};
export type GamedayPhotoOutcome =
  | Exclude<CelticsPhotoServiceOutcome, { status: "available" }>
  | {
      status: "available";
      matches: CelticsPhotoMatch[];
      previousMeeting: PreviousMeetingSummary | null;
    };

export function matchGamedayPhotos(
  photos: CelticsPhotoCandidate[],
  draft: GamedayDraft,
  meeting: VerifiedCelticsGame,
  now: number,
): CelticsPhotoMatch[] {
  const opponent =
    draft.game.homeTeam.id === "2" ? draft.game.awayTeam : draft.game.homeTeam;
  const previousOpponent =
    meeting.homeTeam.id === "2" ? meeting.awayTeam : meeting.homeTeam;
  if (
    !Number.isFinite(now) ||
    Date.parse(draft.game.startsAt) <= now ||
    Date.parse(meeting.startsAt) >= Date.parse(draft.game.startsAt) ||
    Date.parse(meeting.startsAt) > now ||
    previousOpponent.id !== opponent.id
  ) {
    return [];
  }

  return matchPhotosToGame(
    photos.filter((p) => Date.parse(p.postedAt) <= now),
    meeting,
  ).map((match) => ({ ...match, gameId: draft.game.gameId }));
}
export function createGamedayPhotoService(deps: {
  getDraft: (id: string) => Promise<GamedayDraft | undefined>;
  fetchPhotosInWindow: FetchInstagramPhotoWindow;
  findMeeting?: (
    draft: GamedayDraft,
    signal?: AbortSignal,
  ) => Promise<PreviousMeetingOutcome>;
  now?: () => number;
}) {
  return {
    findForDraft: async (
      id: string,
      signal?: AbortSignal,
    ): Promise<GamedayPhotoOutcome> => {
      signal?.throwIfAborted();
      const draft = await deps.getDraft(id);
      signal?.throwIfAborted();
      if (!draft) return { status: "not_found" };
      const now = (deps.now ?? Date.now)();
      if (Date.parse(draft.game.startsAt) <= now)
        return { status: "unavailable" };
      const result = await (deps.findMeeting ?? findPreviousMeeting)(
        draft,
        signal,
      );
      signal?.throwIfAborted();
      if (result.status !== "verified")
        return result.status === "not_found"
          ? { status: "available", matches: [], previousMeeting: null }
          : { status: "unavailable" };
      const meeting = result.game;
      const fetched = await deps.fetchPhotosInWindow(
        {
          startsAt: meeting.startsAt,
          endsAt: new Date(
            Math.min(now, Date.parse(meeting.startsAt) + 8 * 3600000),
          ).toISOString(),
        },
        signal,
      );
      signal?.throwIfAborted();
      if (fetched.status !== "available") return fetched;
      const opponent =
        meeting.homeTeam.id === "2" ? meeting.awayTeam : meeting.homeTeam;
      return {
        status: "available",
        matches: matchGamedayPhotos(
          fetched.photos,
          draft,
          meeting,
          (deps.now ?? Date.now)(),
        ),
        previousMeeting: {
          gameId: meeting.gameId,
          startsAt: meeting.startsAt,
          sourceUrl: meeting.sourceUrl,
          opponent: opponent.displayName,
        },
      };
    },
  };
}
