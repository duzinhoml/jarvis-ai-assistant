/** Credential-free synthetic Gameday dependencies for browser tests only. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGamedayService } from "../celtics/gameday/service.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
import { renderGamedayPost } from "../celtics/gameday/render.js";
import { createGamedayPhotoService } from "../celtics/gameday/photos.js";
import { createCelticsPhotoPreviewCache } from "../celtics/photoPreviewCache.js";
import { createCelticsPhotoPreviewService } from "../celtics/photoPreviewService.js";
export function gamedayPreview(photo: Uint8Array) {
  const root = mkdtempSync(join(tmpdir(), "jarvis-gameday-preview-"));
  const fixture = JSON.parse(
    readFileSync(
      new URL("../tests/fixtures/gameday.json", import.meta.url),
      "utf8",
    ),
  );
  const startsAt = new Date(Date.now() + 86400000).toISOString();
  fixture.schedule.events[0].date = startsAt;
  fixture.scoreboard.events[0].date = startsAt;
  for (const c of [
    fixture.schedule.events[0].competitions[0],
    fixture.scoreboard.events[0].competitions[0],
  ])
    c.date = startsAt;
  const service = createGamedayService(join(root, "drafts.json"), {
    fetchSchedule: async () => structuredClone(fixture.schedule),
    fetchScoreboard: async () => structuredClone(fixture.scoreboard),
    now: Date.now,
  });
  const reviews = createCelticsPostReviewService(
    join(root, "reviews.json"),
    join(root, "images"),
    service.getById,
  );
  const cache = createCelticsPhotoPreviewCache();
  const lookup = createGamedayPhotoService({
    getDraft: service.getById,
    findMeeting: async () => ({
      status: "verified",
      game: {
        provider: "espn",
        gameId: "900123",
        status: "final",
        startsAt: new Date(Date.now() - 30 * 86400000).toISOString(),
        homeTeam: {
          id: "2",
          displayName: "Boston Celtics",
          abbreviation: "BOS",
          score: 115,
        },
        awayTeam: {
          id: "22",
          displayName: "Portland Trail Blazers",
          abbreviation: "POR",
          score: 105,
        },
        overtimePeriods: 0,
        sourceUrl: "https://www.espn.com/nba/game/_/gameId/900123",
        verifiedAt: new Date().toISOString(),
      },
    }),
    fetchPhotosInWindow: async (window) => ({
      status: "available",
      photos: [
        {
          id: "123456789",
          postId: "987654321",
          sourceUrl: "https://www.instagram.com/p/PreviewGameday/",
          imageUrl: "https://example.cdninstagram.com/unused",
          postedAt: new Date(
            Date.parse(window.startsAt) + 3600000,
          ).toISOString(),
          caption:
            "Synthetic preview: Celtics vs Trail Blazers. Confirm the matchup before using.",
        },
      ],
    }),
  });
  const previews = createCelticsPhotoPreviewService({
    lookup,
    cache,
    download: async () => ({
      status: "available",
      bytes: photo,
      contentType: "image/png",
    }),
    decode: async () => ({
      bytes: photo,
      contentType: "image/png",
      width: 1080,
      height: 1350,
    }),
  });
  const renderer = {
    renderForReview: async (
      id: string,
      path: string,
      revision: string | null,
      signal?: AbortSignal,
    ) => {
      const d = await service.getById(id);
      if (!d) throw new Error();
      const { png } = await renderGamedayPost(d, path, signal);
      signal?.throwIfAborted();
      return reviews.importForReview(id, png, revision, d.caption);
    },
  };
  return {
    dependencies: {
      service,
      reviews,
      renderer,
      photos: { lookup, cache, previews },
    },
    changeRecords: () => {
      fixture.scoreboard.events[0].competitions[0].competitors.find(
        (c: any) => c.team.id === "2",
      ).records[0].summary = "22-8";
    },
    reset: () => {
      fixture.scoreboard.events[0].competitions[0].competitors.find(
        (c: any) => c.team.id === "2",
      ).records[0].summary = "21-8";
      rmSync(join(root, "drafts.json"), { force: true });
      rmSync(join(root, "reviews.json"), { force: true });
    },
    close: () => rmSync(root, { recursive: true, force: true }),
  };
}
