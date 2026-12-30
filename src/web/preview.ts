import { publishingPreview } from "./publishingPreview.js";
/** Isolated synthetic preview. No environment loading, credentials, voice, real watcher or live data. */
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { createWorkflowServer } from "./server.js";
import { createWorkflowRunManager } from "./runManager.js";
import { createCelticsDraftRunManager } from "../celtics/runManager.js";
import { createCelticsWatcher } from "../celtics/watcher.js";
import type { CelticsFinalScoreDraft } from "../celtics/types.js";
import type { CelticsPostReview } from "../celtics/reviewTypes.js";
import type { CodingSessionHandoffSnapshot } from "../workflows/handoffTypes.js";
import type { CelticsPhotoPreview } from "../celtics/photoTypes.js";
import { parseStoredCelticsDraft } from "../celtics/draftValidation.js";

import { gamedayPreview } from "./gamedayPreview.js";
const origin = "http://127.0.0.1:4321";
const image = readFileSync(
  new URL("./preview-assets/demo-post.png", import.meta.url),
);
const photo = readFileSync(
  new URL("./preview-assets/demo-photo.png", import.meta.url),
);
const sha = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
const recent = parseStoredCelticsDraft(
  JSON.parse(
    readFileSync(
      new URL("./preview-assets/recent-game.json", import.meta.url),
      "utf8",
    ),
  ),
);
if (!recent) throw new Error("The recent-game preview fixture is invalid.");
const recentImage = readFileSync(
  new URL("./preview-assets/recent-post.png", import.meta.url),
);
const imageFor = (id: string) => (id === recent.id ? recentImage : image);
function game(
  id: string,
  date: string,
  abbreviation: string,
  opponent: string,
): CelticsFinalScoreDraft {
  return {
    id: `espn-${id}`,
    createdAt: date,
    caption: `FINAL ☘️ | Celtics 115, ${opponent} 105\n\nBoston gets the win over ${opponent}. Who stood out to you tonight?`,
    game: {
      provider: "espn",
      gameId: id,
      status: "final",
      startsAt: date,
      verifiedAt: date,
      overtimePeriods: 0,
      awayTeam: {
        id: "2",
        displayName: "Boston Celtics",
        abbreviation: "BOS",
        score: 115,
      },
      homeTeam: { id: "17", displayName: opponent, abbreviation, score: 105 },
      sourceUrl: `https://www.espn.com/nba/game/_/gameId/${id}`,
    },
  };
}
const first = game(
  "401910098",
  "2026-12-13T20:00:00.000Z",
  "BKN",
  "Brooklyn Nets",
);
let drafts = [recent, first];
let note: CodingSessionHandoffSnapshot = {
  note: {
    content:
      "Completed the Celtics final-score watcher.\nNext: verify automatic game-list updates without disturbing a staged photo.\nKeep post approval and publishing manual.",
    updatedAt: "2026-12-19T15:00:00.000Z",
  },
  revision: sha("handoff"),
};
let revision = 1;
const reviews = new Map<string, CelticsPostReview>();
reviews.set(first.id, {
  draftId: first.id,
  imageSha256: sha(image),
  revision: sha("review-1"),
  caption: first.caption,
  status: "awaiting_review",
  updatedAt: "2026-12-19T15:00:00.000Z",
});
reviews.set(recent.id, {
  draftId: recent.id,
  imageSha256: sha(recentImage),
  revision: sha("recent-review"),
  caption: recent.caption,
  status: "awaiting_review",
  updatedAt: recent.createdAt,
});
const manager = createWorkflowRunManager(async (signal, request) => {
  await new Promise((resolve) => setTimeout(resolve, 700));
  if (signal.aborted) return { status: "cancelled", steps: [] };
  return {
    status: "completed",
    steps: [
      {
        step: "open_workspace",
        status: "completed",
        message: "Preview only: no application was opened.",
      },
      {
        step: "read_checkpoint",
        status: "completed",
        message: "Synthetic checkpoint loaded for UI review.",
      },
      {
        step: "prepare_briefing",
        status: "completed",
        message: "Your coding-session briefing is ready.",
      },
    ],
    briefing: `CURRENT MILESTONE\nJARVIS Mark II — a more focused browser workspace\n\nLAST COMPLETED\nVerified final-score watching and automatic saved-game updates.\n\nNEXT STEP\n${request?.goal || "Review the new Workspace and Celtics Studio on desktop and iPhone."}\n\nKNOWN BLOCKERS\nNone in this synthetic preview. No live services are connected.`,
  };
});
const celtics = {
  run: async () => ({ status: "existing" as const, draft: drafts[0]! }),
  list: async () => structuredClone(drafts),
  getById: async (id: string) =>
    structuredClone(drafts.find((d) => d.id === id)),
};
const save = async (id: string, expected: string | null) => {
  const current = reviews.get(id);
  if ((current?.revision ?? null) !== expected)
    return { status: "conflict" as const, review: current ?? null };
  const value: CelticsPostReview = {
    draftId: id,
    imageSha256: sha(imageFor(id)),
    revision: sha(`review-${++revision}`),
    caption: drafts.find((d) => d.id === id)!.caption,
    status: "awaiting_review",
    updatedAt: new Date().toISOString(),
  };
  reviews.set(id, value);
  return { status: "saved" as const, review: value };
};
const watcher = createCelticsWatcher({
  check: async () => ({ status: "existing", draft: drafts[0]! }),
  now: Date.now,
  intervalMs: 60000,
});
type Dependencies = NonNullable<Parameters<typeof createWorkflowServer>[5]>;
const cached = new Map<
  string,
  { preview: CelticsPhotoPreview; photo: { bytes: Uint8Array } }
>();
const gameday = gamedayPreview(photo);
const previewReviews = {
  list: async () => [...reviews.values()],
  getByDraftId: async (id: string) => structuredClone(reviews.get(id)),
  getImageForReview: async (id: string, hash: string) =>
    reviews.get(id)?.imageSha256 === hash ? imageFor(id) : undefined,
  importForReview: async (
    id: string,
    _bytes: unknown,
    expected: string | null,
  ) => save(id, expected),
  saveCaption: async (input: {
    draftId: string;
    caption: string;
    expectedRevision: string;
  }) => {
    const value = reviews.get(input.draftId);
    if (!value) return { status: "not_found" as const };
    if (value.revision !== input.expectedRevision)
      return { status: "conflict" as const, review: value };
    const changed = {
      ...value,
      sourceCaption: value.sourceCaption ?? value.caption,
      caption: input.caption,
      status: "awaiting_review" as const,
      revision: sha(`caption-${++revision}`),
      updatedAt: new Date().toISOString(),
    };
    reviews.set(input.draftId, changed);
    return { status: "saved" as const, review: changed };
  },
  decideReview: async (input: {
    draftId: string;
    expectedRevision: string;
    status: "approved" | "needs_review";
  }) => {
    const value = reviews.get(input.draftId);
    if (!value || value.revision !== input.expectedRevision)
      return { status: "conflict" as const, review: value ?? null };
    const changed = {
      ...value,
      status: input.status,
      revision: sha(`review-${++revision}`),
      updatedAt: new Date().toISOString(),
    };
    reviews.set(input.draftId, changed);
    return { status: "saved" as const, review: changed };
  },
};
const publication = publishingPreview(
  { final: previewReviews, gameday: gameday.dependencies.reviews },
  async (id, sourceCaption, signal) => {
    const d = await gameday.dependencies.service.getById(id);
    if (!d) return false;
    const r = await gameday.dependencies.service.confirm(
      id,
      d.revision,
      signal,
    );
    return r.status === "current" && r.draft.caption === sourceCaption;
  },
);
const backend = createWorkflowServer(
  manager,
  origin,
  () => false,
  undefined,
  {
    load: async () => note.note,
    loadSnapshot: async () => structuredClone(note),
    saveIfCurrent: async (input: {
      content: string;
      expectedRevision: string | null;
    }) => {
      if (input.expectedRevision !== note.revision)
        return { status: "conflict", snapshot: structuredClone(note) };
      note = {
        note: { content: input.content, updatedAt: new Date().toISOString() },
        revision: sha(`note-${++revision}`),
      };
      return { status: "saved", snapshot: structuredClone(note) };
    },
  } as Parameters<typeof createWorkflowServer>[4],
  {
    manager: createCelticsDraftRunManager(celtics.run),
    service: celtics,
    watcher,
    renderer: {
      renderForReview: async (
        id: string,
        _path: string,
        expected: string | null,
      ) => save(id, expected),
    },
    reviews: previewReviews,
    photos: {
      lookup: {
        findForDraft: async (id: string) => ({
          status: "available",
          matches: [
            {
              gameId: id.slice(5),
              opponentMentioned: false,
              photo: {
                id: "123456789",
                postId: "987654321",
                imageUrl: "https://example.cdninstagram.com/unused",
                sourceUrl: "https://www.instagram.com/p/PreviewOnly/",
                postedAt: "2026-12-13T22:00:00.000Z",
                caption:
                  "Synthetic photo candidate for UI testing; not a live Instagram post.",
              },
            },
          ],
        }),
      },
      previews: {
        prepareForDraft: async (id: string) => {
          const value: CelticsPhotoPreview = {
            id: randomUUID(),
            draftId: id,
            sourceUrl: "https://www.instagram.com/p/PreviewOnly/",
            postedAt: "2026-12-13T22:00:00.000Z",
            caption: "Synthetic photo candidate",
            opponentMentioned: false,
            width: 1080,
            height: 1350,
          };
          cached.set(value.id, { preview: value, photo: { bytes: photo } });
          return { status: "available", preview: value };
        },
      },
      cache: {
        get: (id: string, key: string) => {
          const value = cached.get(key);
          return value?.preview.draftId === id ? value : undefined;
        },
      },
    },
  } as unknown as Dependencies,
  undefined,
  gameday.dependencies,
  publication.service,
);
const handler = backend.listeners("request")[0]!;
const server = createServer(async (req, res) => {
  if (req.url?.startsWith("/__preview/")) {
    if (
      req.headers.host !== "127.0.0.1:4321" ||
      req.method !== "POST" ||
      req.headers.origin !== origin ||
      req.headers["x-jarvis-request"] !== "workflow"
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.url === "/__preview/reset") {
      watcher.stop();
      await publication.reset();
      gameday.reset();
      drafts = [first];
      note = {
        note: {
          content:
            "Completed the Celtics final-score watcher.\nNext: verify automatic game-list updates without disturbing a staged photo.\nKeep post approval and publishing manual.",
          updatedAt: "2026-12-19T15:00:00.000Z",
        },
        revision: sha(`reset-${++revision}`),
      };
      reviews.clear();
      reviews.set(first.id, {
        draftId: first.id,
        imageSha256: sha(image),
        revision: sha(`reset-review-${++revision}`),
        caption: first.caption,
        status: "awaiting_review",
        updatedAt: "2026-12-19T15:00:00.000Z",
      });
    } else if (req.url === "/__preview/publish-uncertain") {
      publication.uncertain();
    } else if (req.url === "/__preview/game") {
      if (!drafts.some((d) => d.id === "espn-401910117"))
        drafts.unshift(
          game(
            "401910117",
            "2026-12-19T00:00:00.000Z",
            "WAS",
            "Washington Wizards",
          ),
        );
      watcher.stop();
      watcher.start();
    } else if (req.url === "/__preview/gameday-change") {
      gameday.changeRecords();
    } else if (req.url === "/__preview/handoff-conflict") {
      note = {
        note: {
          content: "Newer handoff saved from another device.",
          updatedAt: new Date().toISOString(),
        },
        revision: sha(`conflict-${++revision}`),
      };
    }
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end('{"preview":true}');
    return;
  }
  void handler(req, res);
});
server.listen(4321, "127.0.0.1", () =>
  console.log(
    "Isolated synthetic React preview: http://127.0.0.1:4321 · no live data or credentials",
  ),
);
const stop = () => {
  void publication.close();
  gameday.close();
  watcher.stop();
  server.closeAllConnections();
  server.close();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
