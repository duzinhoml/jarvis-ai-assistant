import { configuredPublishing } from "../instagram/publishing/runtime.js";
import { createWorkflowRunManager } from "./runManager.js";
import { createWorkflowServer } from "./server.js";
import {
  prepareCodingSession,
  codingSessionConfig,
  macCodingSessionDependencies,
} from "../workflows/index.js";
import { codingSessionHandoffPath } from "../workflows/config.js";
import { createCodingSessionHandoffStore } from "../workflows/handoffStore.js";
import { createCelticsDraftService } from "../celtics/service.js";
import {
  celticsDraftFilePath,
  celticsPostReviewFilePath,
  celticsPostImageDirectory,
} from "../celtics/config.js";
import { createCelticsDraftRunManager } from "../celtics/runManager.js";
import { createConfiguredCanvaService } from "../canva/service.js";
import { handleCanvaRequest } from "../canva/routes.js";
import { loadWorkflowEnvironment } from "./environment.js";
import { createCelticsPostReviewService } from "../celtics/reviewService.js";
import { createCelticsRenderReviewService } from "../celtics/renderReviewService.js";
import { createInstagramPhotoSource } from "../instagram/photoSource.js";
import { createCelticsPhotoService } from "../celtics/photoService.js";
import { createCelticsPhotoPreviewCache } from "../celtics/photoPreviewCache.js";
import { createCelticsPhotoPreviewService } from "../celtics/photoPreviewService.js";
import { downloadInstagramPhoto } from "../instagram/photoDownload.js";
import { decodeCelticsPhoto } from "../celtics/photoDecode.js";
import { createCelticsWatcher } from "../celtics/watcher.js";
import { createGamedayServices } from "../celtics/gameday/index.js";

loadWorkflowEnvironment();

const port: number = 3210;
const origin: string = `http://127.0.0.1:${port}`;
const remoteOrigin = process.argv[2];

const handoffStore = createCodingSessionHandoffStore(codingSessionHandoffPath);

const celticsService = createCelticsDraftService(celticsDraftFilePath);
const instagramPhotoSource = createInstagramPhotoSource(
  process.env.INSTAGRAM_ACCESS_TOKEN,
);

const celticsPhotoService = createCelticsPhotoService({
  getDraft: celticsService.getById,
  fetchPhotos: instagramPhotoSource.fetchPhotos,
});

const celticsPhotoPreviewCache = createCelticsPhotoPreviewCache();
const celticsPhotoPreviewService = createCelticsPhotoPreviewService({
  lookup: celticsPhotoService,
  cache: celticsPhotoPreviewCache,
  download: downloadInstagramPhoto,
  decode: decodeCelticsPhoto,
});

const celticsReviewService = createCelticsPostReviewService(
  celticsPostReviewFilePath,
  celticsPostImageDirectory,
  celticsService.getById,
);
const celticsRenderReviewService = createCelticsRenderReviewService({
  getDraft: celticsService.getById,
  importForReview: celticsReviewService.importForReview,
});

const celticsWatcher = createCelticsWatcher({
  check: celticsService.run,
  now: Date.now,
  intervalMs: 60_000,
});

const celticsManager = createCelticsDraftRunManager(celticsService.run);

const canvaService = createConfiguredCanvaService();

const gamedayServices = createGamedayServices(
  instagramPhotoSource.fetchPhotosInWindow,
);
const publishing = configuredPublishing(
  { final: celticsReviewService, gameday: gamedayServices.reviews },
  async (id, sourceCaption, signal) => {
    const draft = await gamedayServices.service.getById(id);
    if (!draft) return false;
    const checked = await gamedayServices.service.confirm(
      id,
      draft.revision,
      signal,
    );
    return (
      checked.status === "current" && checked.draft.caption === sourceCaption
    );
  },
  {
    instagramToken: process.env.INSTAGRAM_ACCESS_TOKEN,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
  },
);

const manager = createWorkflowRunManager(async (signal, request) => {
  const handoff = await handoffStore.load();

  return prepareCodingSession(
    codingSessionConfig,
    macCodingSessionDependencies,
    signal,
    request,
    handoff,
  );
});

let shuttingDown: boolean = false;
const server = createWorkflowServer(
  manager,
  origin,
  () => shuttingDown,
  remoteOrigin,
  handoffStore,
  {
    manager: celticsManager,
    service: celticsService,
    watcher: celticsWatcher,
    reviews: celticsReviewService,
    renderer: celticsRenderReviewService,
    photos: {
      lookup: celticsPhotoService,
      previews: celticsPhotoPreviewService,
      cache: celticsPhotoPreviewCache,
    },
  },
  { service: canvaService, handle: handleCanvaRequest },
  gamedayServices,
  publishing,
);

server.on("error", () => {
  console.error(
    "JARVIS workflow server could not start or continue. Check whether port 3210 is already in use.",
  );
  process.exitCode = 1;
});

const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  celticsWatcher.stop();
  publishing.stop();

  console.log("[workflow-server] Shutdown signal received.");
  void canvaService.close();

  const run = manager.getCurrentRun();
  if (run?.status === "running") manager.cancelRun(run.id);

  const celticsRun = celticsManager.getCurrentRun();
  if (celticsRun?.status === "running") celticsManager.cancelRun(celticsRun.id);

  const shutdownTimer = setTimeout(() => {
    server.closeAllConnections();
  }, 2000);

  server.close(() => {
    clearTimeout(shutdownTimer);
    console.log("JARVIS workflow server stopped accepting connections.");
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(port, "127.0.0.1", () => {
  console.log(`JARVIS workflow server is listening at ${origin}`);

  if (process.send && process.connected) {
    process.send({ type: "workflow-ready" }, (error) => {
      if (error) {
        console.error(
          "[workflow-server] Could not notify the launcher that startup completed.",
        );

        process.exitCode = 1;
        shutdown();
      }
    });
  }
});
