import type {
  createPublishingService,
  PostKind,
} from "../instagram/publishing/service.js";
import {
  createServer,
  type ServerResponse,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import type {
  CodingSessionRequest,
  WorkflowAdmission,
} from "../workflows/runTypes.js";
import type { createWorkflowRunManager } from "./runManager.js";
import { renderWorkflowPage, renderLegacyWorkflowPage } from "./page.js";
import { readFileSync } from "node:fs";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCodingSessionBody } from "../workflows/sessionRequest.js";
import type { createCodingSessionHandoffStore } from "../workflows/handoffStore.js";
import { parseHandoffSaveBody } from "../workflows/handoffValidation.js";
import type { CodingSessionHandoffSaveRequest } from "../workflows/handoffTypes.js";
import type { createCelticsDraftRunManager } from "../celtics/runManager.js";
import type { createCelticsDraftService } from "../celtics/service.js";
import type { createCelticsPostReviewService } from "../celtics/reviewService.js";
import type { createCelticsRenderReviewService } from "../celtics/renderReviewService.js";
import type { createCelticsPhotoService } from "../celtics/photoService.js";
import type { createCelticsPhotoPreviewService } from "../celtics/photoPreviewService.js";
import type { createCelticsPhotoPreviewCache } from "../celtics/photoPreviewCache.js";
import type { createCelticsWatcher } from "../celtics/watcher.js";
import type { CanvaService } from "../canva/service.js";
import { createCelticsPhotoSuggestion } from "../celtics/photoSuggestion.js";
import type { createGamedayService } from "../celtics/gameday/service.js";

type CodingSessionHandoffStore = ReturnType<
  typeof createCodingSessionHandoffStore
>;

type WorkflowRunManager = ReturnType<typeof createWorkflowRunManager>;

type CelticsServerDependencies = {
  manager: ReturnType<typeof createCelticsDraftRunManager>;
  service: ReturnType<typeof createCelticsDraftService>;
  reviews?: ReturnType<typeof createCelticsPostReviewService>;
  renderer?: ReturnType<typeof createCelticsRenderReviewService>;
  watcher?: ReturnType<typeof createCelticsWatcher>;
  photos?: {
    lookup: ReturnType<typeof createCelticsPhotoService>;
    previews: ReturnType<typeof createCelticsPhotoPreviewService>;
    cache: ReturnType<typeof createCelticsPhotoPreviewCache>;
  };
};

export type GamedayServerDependencies = {
  service: ReturnType<typeof createGamedayService>;
  reviews: NonNullable<CelticsServerDependencies["reviews"]>;
  renderer: NonNullable<CelticsServerDependencies["renderer"]>;
  photos: NonNullable<CelticsServerDependencies["photos"]>;
};

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const readAdmission = (
  headers: IncomingHttpHeaders,
): WorkflowAdmission | null | undefined => {
  const id = headers["x-jarvis-run-id"];
  const serviceId = headers["x-jarvis-service-id"];
  const rawSequence = headers["x-jarvis-sequence"];
  if (id === undefined && serviceId === undefined && rawSequence === undefined)
    return undefined;
  if (
    typeof id !== "string" ||
    !uuidPattern.test(id) ||
    typeof serviceId !== "string" ||
    !uuidPattern.test(serviceId) ||
    typeof rawSequence !== "string" ||
    !/^(0|[1-9][0-9]*)$/.test(rawSequence) ||
    !Number.isSafeInteger(Number(rawSequence))
  ) {
    return null;
  }

  return { id, serviceId, sequence: Number(rawSequence) };
};

const sendJson = (
  response: ServerResponse,
  statusCode: number,
  body: unknown,
): void => {
  response.statusCode = statusCode;

  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  response.end(JSON.stringify(body));
};

class RequestBodyTooLargeError extends Error {}

const readRequestBytes = async (
  request: IncomingMessage,
  maxBytes: number = 2048,
  signal?: AbortSignal,
): Promise<Buffer> => {
  let totalBytes: number = 0;
  let chunks: Buffer[] = [];
  let tooLarge: boolean = false;

  let onAbort: (() => void) | undefined;
  return new Promise<Buffer>((resolve, reject) => {
    onAbort = () => {
      tooLarge = true;
      chunks.length = 0;
      reject(new Error("The request was cancelled."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    request.on("data", (chunk: Buffer) => {
      if (tooLarge) return;

      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        reject(
          new RequestBodyTooLargeError(
            `The request body exceeds ${maxBytes} bytes.`,
          ),
        );
        return;
      }

      chunks.push(chunk);
    });

    request.on("end", () => {
      if (!tooLarge) {
        resolve(Buffer.concat(chunks));
      }
    });

    request.on("error", (error) => {
      reject(error);
    });

    request.on("aborted", () => {
      reject(new Error("The coding-session request was aborted."));
    });
  }).finally(() => {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  });
};

const readRequestBody = async (
  request: IncomingMessage,
  maxBytes: number = 2048,
): Promise<string> =>
  (await readRequestBytes(request, maxBytes)).toString("utf8");

export const createWorkflowServer = (
  manager: WorkflowRunManager,
  expectedOrigin: string,
  isShuttingDown: () => boolean = () => false,
  remoteOrigin?: string,
  handoffStore?: CodingSessionHandoffStore,
  celtics?: CelticsServerDependencies,
  canva?: {
    service: CanvaService;
    handle: typeof import("../canva/routes.js").handleCanvaRequest;
  },
  gameday?: GamedayServerDependencies,
  publishing?: ReturnType<typeof createPublishingService>,
) => {
  const originUrl = new URL(expectedOrigin);

  if (originUrl.protocol !== "http:" || originUrl.hostname !== "127.0.0.1") {
    throw new Error(
      "The workflow server requires an HTTP origin on 127.0.0.1.",
    );
  }

  if (expectedOrigin !== originUrl.origin) {
    throw new Error(
      "The workflow origin must contain only the scheme, host, and port.",
    );
  }

  if (!originUrl.port || !Number(originUrl.port)) {
    throw new Error(
      "The workflow origin requires an explicit port between 1 and 65535.",
    );
  }

  const expectedHost = originUrl.host;

  const originByHost = new Map<string, string>([
    [expectedHost, expectedOrigin],
  ]);

  if (remoteOrigin !== undefined) {
    const remoteUrl = new URL(remoteOrigin);
    if (
      remoteUrl.protocol !== "https:" ||
      !remoteUrl.hostname.endsWith(".ts.net") ||
      remoteUrl.port !== ""
    ) {
      throw new Error(
        "The remote workflow origin requires HTTPS on a Tailscale hostname using the default port.",
      );
    }

    if (remoteOrigin !== remoteUrl.origin) {
      throw new Error(
        "The remote workflow origin must contain only the scheme and hostname.",
      );
    }

    originByHost.set(remoteUrl.host, remoteOrigin);
  }

  const clientScript = readFileSync(
    new URL("./client.js", import.meta.url),
    "utf8",
  );

  let renderingPhoto = false;
  let preparingPhotoPreview = false;
  let verifyingGameday = false;

  return createServer(async (request, response) => {
    const requestOrigin = originByHost.get(request.headers.host ?? "");

    if (requestOrigin === undefined) {
      sendJson(response, 403, { error: "This host is not allowed." });
      return;
    }

    if (isShuttingDown()) {
      response.setHeader("Connection", "close");
      sendJson(response, 503, {
        error: "The workflow server is shutting down.",
      });
      return;
    }

    if (request.method === "POST") {
      if (request.headers.origin !== requestOrigin) {
        sendJson(response, 403, {
          error: "This request origin is not allowed",
        });
        return;
      }

      if (request.headers["x-jarvis-request"] !== "workflow") {
        sendJson(response, 403, {
          error: "The workflow request header is required",
        });
        return;
      }
    }

    if (
      request.method === "GET" &&
      (request.url === "/ui/app.js" || request.url === "/ui/app.css")
    ) {
      try {
        const script = request.url === "/ui/app.js";
        const bytes = readFileSync(
          new URL(
            script ? "../../dist/browser/app.js" : "../../dist/browser/app.css",
            import.meta.url,
          ),
        );
        response.statusCode = 200;
        response.setHeader(
          "Content-Type",
          script ? "text/javascript; charset=utf-8" : "text/css; charset=utf-8",
        );
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.end(bytes);
      } catch {
        sendJson(response, 503, {
          error:
            "The browser UI build is unavailable. Run npm run build:web and retry.",
        });
      }
      return;
    }

    if (request.method === "GET" && request.url === "/legacy") {
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.end(renderLegacyWorkflowPage());
      return;
    }

    if (request.method === "GET" && request.url === "/") {
      response.statusCode = 200;

      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");

      response.end(renderWorkflowPage());
      return;
    }

    if (request.method === "GET" && request.url === "/client.js") {
      response.statusCode = 200;

      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");

      response.end(clientScript);
      return;
    }

    if (request.method === "GET" && request.url === "/canva-client.js") {
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.end(
        readFileSync(new URL("./canva-client.js", import.meta.url), "utf8"),
      );
      return;
    }

    if (request.method === "GET" && request.url === "/watcher-client.js") {
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.end(
        readFileSync(new URL("./watcher-client.js", import.meta.url), "utf8"),
      );
      return;
    }

    if (request.method === "GET" && request.url === "/review-client.js") {
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/javascript; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.end(
        readFileSync(new URL("./review-client.js", import.meta.url), "utf8"),
      );
      return;
    }

    if (
      canva &&
      (await canva.handle(
        request,
        response,
        expectedOrigin,
        canva.service,
        celtics?.service.getById,
        readRequestBody,
        sendJson,
      ))
    )
      return;

    const watcherRoute = request.url?.match(
      /^\/api\/celtics\/watcher(?:\/(start|stop))?$/,
    );
    if (watcherRoute) {
      const action = watcherRoute[1];
      if (request.method !== (action ? "POST" : "GET")) {
        sendJson(response, 405, {
          error: "This watcher route does not support that method.",
        });
        return;
      }
      const watcher = celtics?.watcher;
      if (!watcher) {
        sendJson(response, 503, {
          error:
            "The Celtics watcher is unavailable. You can still request a draft manually.",
        });
        return;
      }
      try {
        if (action) {
          request.resume();
          if (action === "start") watcher.start();
          else watcher.stop();
        }
        sendJson(response, 200, { watcher: watcher.getStatus() });
      } catch {
        sendJson(response, 500, {
          error:
            "The watcher request was not confirmed. Refresh its status before retrying.",
        });
      }
      return;
    }

    const publishingRoute = request.url?.match(
      /^\/api\/celtics\/(gameday\/)?publishing\/(espn-\d+)(?:\/(start|retry|check))?$/,
    );
    if (publishingRoute) {
      const [, gamedayPart, id, action] = publishingRoute;
      const kind: PostKind = gamedayPart ? "gameday" : "final";
      if (request.method !== (action ? "POST" : "GET")) {
        sendJson(response, 405, {
          error: "This publishing route does not support that method.",
        });
        return;
      }
      if (!publishing) {
        sendJson(response, 503, {
          error: "Instagram publishing is unavailable.",
        });
        return;
      }
      try {
        if (!action) {
          sendJson(response, 200, await publishing.get(kind, id!));
          return;
        }
        if (action === "check") {
          request.resume();
          sendJson(response, 200, await publishing.reconcile(kind, id!));
          return;
        }
        const body = JSON.parse(await readRequestBody(request, 1024));
        if (
          !body ||
          typeof body !== "object" ||
          Array.isArray(body) ||
          Object.keys(body).length !== 2 ||
          typeof body.expectedRevision !== "string" ||
          !/^[a-f0-9]{64}$/.test(body.expectedRevision) ||
          body.confirmation !== "publish_to_celticshustle"
        ) {
          sendJson(response, 400, {
            error:
              "Confirm publishing to @celticshustle with the current approved revision.",
          });
          return;
        }
        const result = await publishing.start(
          kind,
          id!,
          body.expectedRevision,
          action === "retry",
        );
        sendJson(
          response,
          result.status === "started"
            ? 202
            : result.status === "busy" || result.status === "conflict"
              ? 409
              : result.status === "unconfigured"
                ? 503
                : 200,
          result,
        );
      } catch {
        sendJson(response, 503, {
          error:
            "Publishing status was not confirmed. Check Instagram status before taking another action; no request was automatically repeated.",
        });
      }
      return;
    }

    const isGameday = request.url?.startsWith("/api/celtics/gameday/") ?? false;
    const postServices = isGameday ? gameday : celtics;
    if (
      request.url === "/api/celtics/gameday/drafts" ||
      request.url === "/api/celtics/gameday/verify"
    ) {
      const verify = request.url.endsWith("/verify");
      if (request.method !== (verify ? "POST" : "GET")) {
        sendJson(response, 405, {
          error: "This Gameday route does not support that method.",
        });
        return;
      }
      if (!gameday) {
        sendJson(response, 503, { error: "Gameday is unavailable." });
        return;
      }
      if (verify && verifyingGameday) {
        sendJson(response, 409, {
          error: "A Gameday verification is already running.",
        });
        return;
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      const close = () => {
        if (!response.writableEnded) abort();
      };
      const timeout = setTimeout(abort, 30_000);
      const shutdown = setInterval(() => {
        if (isShuttingDown()) abort();
      }, 100);
      shutdown.unref();
      request.once("aborted", abort);
      response.once("close", close);
      try {
        if (verify) {
          verifyingGameday = true;
          request.resume();
        }
        const result = verify
          ? await gameday.service.verify(controller.signal)
          : { drafts: await gameday.service.list() };
        controller.signal.throwIfAborted();
        if (!response.destroyed) sendJson(response, 200, result);
      } catch {
        if (!response.destroyed)
          sendJson(response, 503, {
            error:
              "The next Celtics matchup, records, venue, or tipoff could not be confirmed. Retry when the source is available.",
          });
      } finally {
        clearTimeout(timeout);
        clearInterval(shutdown);
        request.removeListener("aborted", abort);
        response.removeListener("close", close);
        if (verify) verifyingGameday = false;
      }
      return;
    }

    const photoRoute = request.url?.match(
      /^\/api\/celtics\/(?:gameday\/)?photos\/(espn-\d+)\/(suggestions|previews\/(\d+)|images\/([0-9a-f-]+)\.png)$/,
    );
    if (photoRoute) {
      const [, draftId, action, candidateId, previewId] = photoRoute;
      const photos = postServices?.photos;
      const isImage = action!.startsWith("images/");
      if (request.method !== (isImage ? "GET" : "POST")) {
        sendJson(response, 405, {
          error: "This photo route does not support that method.",
        });
        return;
      }
      if (!photos) {
        sendJson(response, 503, {
          error:
            "Instagram photo suggestions are unavailable. You can still upload your own photo.",
        });
        return;
      }
      if (isImage) {
        if (!uuidPattern.test(previewId!)) {
          sendJson(response, 400, {
            error: "The photo preview ID is invalid.",
          });
          return;
        }
        const cached = photos.cache.get(draftId!, previewId!);
        if (!cached) {
          sendJson(response, 404, {
            error:
              "This photo preview expired or was not found. Find photos again.",
          });
          return;
        }
        response.statusCode = 200;
        response.setHeader("Content-Type", "image/png");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Content-Type-Options", "nosniff");
        response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        response.end(Buffer.from(cached.photo.bytes));
        return;
      }
      if (preparingPhotoPreview) {
        sendJson(response, 409, {
          error:
            "A photo lookup or preview is already in progress. Wait before retrying.",
        });
        return;
      }
      preparingPhotoPreview = true;
      const controller = new AbortController();
      const abort = () => controller.abort();
      const disconnected = () => {
        if (!response.writableEnded) abort();
      };
      request.once("aborted", abort);
      response.once("close", disconnected);
      const timeout = setTimeout(abort, 60_000);
      const shutdownPoll = setInterval(() => {
        if (isShuttingDown()) abort();
      }, 100);
      shutdownPoll.unref();
      try {
        request.resume();
        const result =
          action === "suggestions"
            ? await photos.lookup.findForDraft(draftId!, controller.signal)
            : await photos.previews.prepareForDraft(
                draftId!,
                candidateId!,
                controller.signal,
              );
        controller.signal.throwIfAborted();
        if (!response.destroyed) {
          if (result.status === "available" && "matches" in result) {
            sendJson(response, 200, {
              status: "available",
              ...(isGameday && "previousMeeting" in result
                ? { previousMeeting: result.previousMeeting }
                : {}),
              suggestions: result.matches
                .slice(0, 40)
                .map((match) => createCelticsPhotoSuggestion(draftId!, match)),
            });
          } else {
            sendJson(
              response,
              result.status === "not_found"
                ? 404
                : result.status === "unavailable"
                  ? 503
                  : 200,
              result,
            );
          }
        }
      } catch {
        if (!response.destroyed && !response.writableEnded) {
          sendJson(response, 503, {
            error:
              "Photo lookup or preview could not be completed. You can still upload your own photo.",
          });
        }
      } finally {
        clearTimeout(timeout);
        clearInterval(shutdownPoll);
        request.removeListener("aborted", abort);
        response.removeListener("close", disconnected);
        preparingPhotoPreview = false;
      }
      return;
    }

    const reviewRoute = request.url?.match(
      /^\/api\/celtics\/(?:gameday\/)?reviews(?:\/([^/]+)(?:\/(image|render|decision|caption|images\/([^/]+)\.png))?)?$/,
    );

    if (reviewRoute) {
      const reviewDraftId = reviewRoute[1];
      const action = reviewRoute[2];
      const imageSha256 = reviewRoute[3];
      const readReview = request.method === "GET" && action === undefined;
      const readImage = request.method === "GET" && imageSha256 !== undefined;
      const uploadImage = request.method === "POST" && action === "image";
      const renderPhoto = request.method === "POST" && action === "render";
      const decideReview = request.method === "POST" && action === "decision";
      const editCaption = request.method === "POST" && action === "caption";

      if (
        !readReview &&
        !readImage &&
        !uploadImage &&
        !renderPhoto &&
        !decideReview &&
        !editCaption
      ) {
        sendJson(response, 404, { error: "Not found." });
        return;
      }
      if (reviewDraftId !== undefined && !/^espn-[0-9]+$/.test(reviewDraftId)) {
        sendJson(response, 400, { error: "The Celtics draft ID is invalid." });
        return;
      }
      if (imageSha256 !== undefined && !/^[a-f0-9]{64}$/.test(imageSha256)) {
        sendJson(response, 400, {
          error: "The post image identifier is invalid.",
        });
        return;
      }
      const reviews = postServices?.reviews;
      if (!reviews) {
        sendJson(response, 503, {
          error: "The Celtics post review service is unavailable.",
        });
        return;
      }

      const editPost = <T>(fn: () => Promise<T>): Promise<T> =>
        publishing
          ? publishing.edit(isGameday ? "gameday" : "final", reviewDraftId!, fn)
          : fn();
      if (editCaption) {
        try {
          const body = JSON.parse(await readRequestBody(request, 12_000));
          if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body) ||
            Object.keys(body).length !== 2 ||
            typeof body.caption !== "string" ||
            !body.caption.trim() ||
            body.caption.length > 2200 ||
            /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body.caption) ||
            typeof body.expectedRevision !== "string" ||
            !/^[a-f0-9]{64}$/.test(body.expectedRevision)
          ) {
            sendJson(response, 400, {
              error:
                "Supply a caption of 1–2200 characters and the current expectedRevision.",
            });
            return;
          }
          if (!reviews.saveCaption) {
            sendJson(response, 503, {
              error: "Caption editing is unavailable.",
            });
            return;
          }
          const result = await editPost(() =>
            reviews.saveCaption({
              draftId: reviewDraftId!,
              caption: body.caption,
              expectedRevision: body.expectedRevision,
            }),
          );
          sendJson(
            response,
            result.status === "not_found"
              ? 404
              : result.status === "conflict"
                ? 409
                : 200,
            result,
          );
        } catch {
          sendJson(response, 400, {
            error:
              "Caption save was not confirmed. Keep your edits and refresh the saved review before retrying.",
          });
        }
        return;
      }

      if (renderPhoto) {
        const renderer = postServices?.renderer;
        if (!renderer) {
          sendJson(response, 503, {
            error: "The Celtics photo renderer is unavailable.",
          });
          return;
        }
        const contentType = request.headers["content-type"];
        if (contentType !== "image/png" && contentType !== "image/jpeg") {
          sendJson(response, 415, {
            error: "Upload a PNG or JPEG game photo.",
          });
          return;
        }
        const revision = request.headers["x-jarvis-review-revision"];
        if (
          typeof revision !== "string" ||
          (revision !== "none" && !/^[a-f0-9]{64}$/.test(revision))
        ) {
          sendJson(response, 400, {
            error:
              "The current review revision is required before rendering a post.",
          });
          return;
        }
        if (renderingPhoto) {
          sendJson(response, 409, {
            error:
              "A Celtics photo is already being rendered. Wait for it to finish before retrying.",
          });
          return;
        }
        renderingPhoto = true;
        const controller = new AbortController();
        const abort = () => controller.abort();
        const disconnected = () => {
          if (!response.writableEnded) abort();
        };
        request.once("aborted", abort);
        response.once("close", disconnected);
        const shutdownPoll = setInterval(() => {
          if (isShuttingDown()) abort();
        }, 100);
        shutdownPoll.unref();
        let directory: string | undefined;
        const uploadTimeout = setTimeout(abort, 15_000);
        try {
          let bytes: Buffer;
          try {
            bytes = await readRequestBytes(
              request,
              10_485_760,
              controller.signal,
            );
            clearTimeout(uploadTimeout);
          } catch (error) {
            if (!response.destroyed) {
              sendJson(
                response,
                isShuttingDown()
                  ? 503
                  : error instanceof RequestBodyTooLargeError
                    ? 413
                    : 400,
                {
                  error:
                    "The photo upload could not be read or exceeded 10 MB.",
                },
              );
            }
            return;
          }
          controller.signal.throwIfAborted();
          const isPng =
            bytes.length >= 8 &&
            bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
          const isJpeg =
            bytes.length >= 3 &&
            bytes[0] === 255 &&
            bytes[1] === 216 &&
            bytes[2] === 255;
          if (
            (contentType === "image/png" && !isPng) ||
            (contentType === "image/jpeg" && !isJpeg)
          ) {
            sendJson(response, 400, {
              error:
                "The uploaded file does not match its PNG or JPEG photo type.",
            });
            return;
          }
          const draft = await postServices!.service.getById(reviewDraftId!);
          if (!draft) {
            sendJson(response, 404, {
              error: "The saved Celtics draft was not found.",
            });
            return;
          }
          if (isGameday && gameday) {
            const revision = request.headers["x-jarvis-game-revision"];
            if (
              typeof revision !== "string" ||
              !/^[a-f0-9]{64}$/.test(revision)
            ) {
              sendJson(response, 400, {
                error: "The current Gameday revision is required.",
              });
              return;
            }
            const checked = await gameday.service.confirm(
              reviewDraftId!,
              revision,
              controller.signal,
            );
            if (checked.status !== "current") {
              sendJson(response, 409, {
                status: "game_changed",
                draft: checked.status === "changed" ? checked.draft : null,
                error:
                  "Gameday information changed or this matchup is no longer the next scheduled game. Verify the matchup again. Your photo has not been saved or approved.",
              });
              return;
            }
          }
          const current = await reviews.getByDraftId(reviewDraftId!);
          const expectedRevision = revision === "none" ? null : revision;
          if ((current?.revision ?? null) !== expectedRevision) {
            sendJson(response, 409, {
              status: "conflict",
              review: current ?? null,
            });
            return;
          }
          if (isShuttingDown()) abort();
          controller.signal.throwIfAborted();
          directory = await mkdtemp(join(tmpdir(), "jarvis-celtics-photo-"));
          const photoPath = join(
            directory,
            contentType === "image/png" ? "photo.png" : "photo.jpg",
          );
          await writeFile(photoPath, bytes, { mode: 0o600, flag: "wx" });
          controller.signal.throwIfAborted();
          const result = await editPost(() =>
            renderer.renderForReview(
              reviewDraftId!,
              photoPath,
              expectedRevision,
              controller.signal,
            ),
          );
          if (!response.destroyed && !controller.signal.aborted) {
            sendJson(
              response,
              result.status === "conflict" ? 409 : 200,
              result,
            );
          }
        } catch {
          if (!response.destroyed && !response.writableEnded) {
            sendJson(response, isShuttingDown() ? 503 : 500, {
              error:
                "Post preparation was not confirmed. Refresh the saved review before retrying; this request did not grant approval.",
            });
          }
        } finally {
          clearTimeout(uploadTimeout);
          clearInterval(shutdownPoll);
          request.removeListener("aborted", abort);
          response.removeListener("close", disconnected);
          if (directory) {
            try {
              await rm(directory, { recursive: true, force: true });
            } catch {
              console.error(
                "[celtics-render] Temporary photo cleanup could not be completed.",
              );
            }
          }
          renderingPhoto = false;
        }
        return;
      }

      if (readReview) {
        try {
          if (reviewDraftId === undefined) {
            sendJson(response, 200, { reviews: await reviews.list() });
          } else {
            const draft = await postServices!.service.getById(reviewDraftId);
            if (!draft) {
              sendJson(response, 404, {
                error: "The saved Celtics draft was not found.",
              });
              return;
            }
            sendJson(response, 200, {
              review: (await reviews.getByDraftId(reviewDraftId)) ?? null,
            });
          }
        } catch {
          sendJson(response, 500, {
            error: "The saved Celtics post reviews could not be loaded.",
          });
        }
        return;
      }

      if (readImage) {
        try {
          const bytes = await reviews.getImageForReview(
            reviewDraftId!,
            imageSha256!,
          );
          if (!bytes) {
            sendJson(response, 404, {
              error: "The requested post image is unavailable.",
            });
            return;
          }
          response.statusCode = 200;
          response.setHeader("Content-Type", "image/png");
          response.setHeader("Content-Length", String(bytes.length));
          response.setHeader("Cache-Control", "no-store");
          response.setHeader("X-Content-Type-Options", "nosniff");
          response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          response.setHeader(
            "Content-Disposition",
            `inline; filename="${imageSha256}.png"`,
          );
          response.end(bytes);
        } catch {
          sendJson(response, 500, {
            error:
              "The saved post image could not be loaded. Import the PNG again before approving.",
          });
        }
        return;
      }

      if (uploadImage) {
        if (request.headers["content-type"] !== "image/png") {
          sendJson(response, 415, {
            error: "Upload the PNG file with Content-Type image/png.",
          });
          return;
        }

        const revision = request.headers["x-jarvis-review-revision"];
        if (
          typeof revision !== "string" ||
          (revision !== "none" && !/^[a-f0-9]{64}$/.test(revision))
        ) {
          sendJson(response, 400, {
            error:
              "The current review revision is required before importing a PNG.",
          });
          return;
        }
        let bytes: Buffer;
        try {
          bytes = await readRequestBytes(request, 10_485_760);
        } catch (error) {
          sendJson(
            response,
            error instanceof RequestBodyTooLargeError ? 413 : 400,
            { error: "The PNG upload could not be read or exceeded 10 MB." },
          );
          return;
        }
        if (!bytes.length) {
          sendJson(response, 400, {
            error: "Choose a PNG no larger than 10 MB.",
          });
          return;
        }
        if (isShuttingDown()) {
          sendJson(response, 503, {
            error: "The workflow server is shutting down.",
          });
          return;
        }
        try {
          const draft = await postServices!.service.getById(reviewDraftId!);
          if (!draft) {
            sendJson(response, 404, {
              error: "The saved Celtics draft was not found.",
            });
            return;
          }
          if (isShuttingDown()) {
            sendJson(response, 503, {
              error: "The workflow server is shutting down.",
            });
            return;
          }
          const result = await editPost(() =>
            reviews.importForReview(
              reviewDraftId!,
              bytes,
              revision === "none" ? null : revision,
            ),
          );
          sendJson(response, result.status === "conflict" ? 409 : 200, result);
        } catch (error) {
          const allowedMessages = [
            "Choose a PNG no larger than 10 MB.",
            "Choose a 1080 × 1350 PNG exported from your Celtics scorecard.",
            "The PNG is damaged or incomplete. Export it again from Canva.",
          ];
          const message =
            typeof error === "object" &&
            error !== null &&
            "message" in error &&
            typeof error.message === "string"
              ? error.message
              : "";
          const invalidImage = allowedMessages.includes(message);
          sendJson(response, invalidImage ? 400 : 500, {
            error: invalidImage
              ? message
              : "The PNG import was not confirmed. Refresh the saved review before retrying; no approval was granted by this request.",
          });
        }
        return;
      }

      if (decideReview) {
        let body: Record<string, unknown>;
        try {
          const input: unknown = JSON.parse(
            await readRequestBody(request, 1024),
          );
          if (!input || typeof input !== "object" || Array.isArray(input))
            throw new Error();
          body = input as Record<string, unknown>;
          if (
            Object.keys(body).length !== 2 ||
            (body.status !== "approved" && body.status !== "needs_review") ||
            typeof body.expectedRevision !== "string" ||
            !/^[a-f0-9]{64}$/.test(body.expectedRevision)
          )
            throw new Error();
        } catch {
          sendJson(response, 400, {
            error:
              "Supply only an approved or needs_review decision and the current expectedRevision.",
          });
          return;
        }
        if (isShuttingDown()) {
          sendJson(response, 503, {
            error: "The workflow server is shutting down.",
          });
          return;
        }
        try {
          if (isGameday && gameday && body.status === "approved") {
            const revision = request.headers["x-jarvis-game-revision"];
            const current = await reviews.getByDraftId(reviewDraftId!);
            if (
              typeof revision !== "string" ||
              !/^[a-f0-9]{64}$/.test(revision)
            ) {
              sendJson(response, 400, {
                error: "The current Gameday revision is required.",
              });
              return;
            }
            const checked = await gameday.service.confirm(
              reviewDraftId!,
              revision,
              AbortSignal.timeout(25_000),
            );
            if (
              checked.status !== "current" ||
              (current?.sourceCaption ?? current?.caption) !==
                checked.draft.caption
            ) {
              sendJson(response, 409, {
                status: "game_changed",
                draft:
                  checked.status === "changed" || checked.status === "current"
                    ? checked.draft
                    : null,
                error:
                  "The matchup or its records changed. Prepare and review the updated Gameday post before approving.",
              });
              return;
            }
          }
          const result = await editPost(() =>
            reviews.decideReview({
              draftId: reviewDraftId!,
              status: body.status as "approved" | "needs_review",
              expectedRevision: body.expectedRevision as string,
            }),
          );
          sendJson(
            response,
            result.status === "not_found"
              ? 404
              : result.status === "conflict"
                ? 409
                : 200,
            result,
          );
        } catch {
          sendJson(response, 500, {
            error:
              "The review decision was not confirmed. Refresh the review and check its image before retrying.",
          });
        }
        return;
      }
    }

    if (request.method === "GET" && request.url === "/api/run") {
      sendJson(response, 200, {
        run: manager.getCurrentRun() ?? null,
        admission: manager.getAdmissionState(),
      });
      return;
    }

    if (request.method === "GET" && request.url === "/api/handoff") {
      if (!handoffStore) {
        sendJson(response, 503, {
          error: "Coding-session handoff storage is unavailable.",
        });
        return;
      }

      try {
        const snapshot = await handoffStore.loadSnapshot();
        sendJson(response, 200, snapshot);
        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The saved coding-session handoff could not be loaded.",
        });
        return;
      }
    }

    if (request.method === "GET" && request.url === "/api/celtics/run") {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      sendJson(response, 200, {
        run: celtics.manager.getCurrentRun() ?? null,
      });

      return;
    }

    const runId = request.url?.match(/^\/api\/celtics\/run\/([^/]+)$/)?.[1];

    if (request.method === "GET" && runId !== undefined) {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      if (!uuidPattern.test(runId)) {
        sendJson(response, 400, { error: "The Celtics run ID is invalid." });
        return;
      }
      const run = celtics.manager.getRun(runId);

      if (run !== undefined) {
        sendJson(response, 200, { run });
        return;
      } else {
        sendJson(response, 404, {
          error: "The requested Celtics draft run is unavailable.",
        });
        return;
      }
    }

    if (request.method === "GET" && request.url === "/api/celtics/drafts") {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      try {
        const drafts = await celtics.service.list();
        sendJson(response, 200, { drafts });
        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The saved Celtics drafts could not be loaded.",
        });
        return;
      }
    }

    const draftId = request.url?.match(
      /^\/api\/celtics\/drafts\/([^/]+)$/,
    )?.[1];

    if (request.method === "GET" && draftId !== undefined) {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      if (!draftId?.match(/^espn-[0-9]+$/)) {
        sendJson(response, 400, { error: "The Celtics draft ID is invalid." });
        return;
      }

      try {
        const draft = await celtics.service.getById(draftId);
        if (draft !== undefined) sendJson(response, 200, { draft });
        else {
          sendJson(response, 404, {
            error: "The requested Celtics draft is unavailable.",
          });
        }

        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The saved Celtics draft could not be loaded.",
        });
        return;
      }
    }

    if (request.method === "POST" && request.url === "/api/celtics/run") {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      const requestedId = request.headers["x-jarvis-run-id"];
      if (typeof requestedId !== "string" || !uuidPattern.test(requestedId)) {
        sendJson(response, 400, { error: "The Celtics run ID is invalid." });
        return;
      }

      const run = celtics.manager.startRun(requestedId);
      if (run === undefined) {
        sendJson(response, 409, {
          error: "A Celtics draft request is already running.",
        });
        return;
      }

      sendJson(response, 202, { run });
      return;
    }

    const celticsCancelId = request.url?.match(
      /^\/api\/celtics\/run\/([^/]+)\/cancel$/,
    )?.[1];

    if (request.method === "POST" && celticsCancelId !== undefined) {
      if (!celtics) {
        sendJson(response, 503, {
          error: "The Celtics draft service is unavailable.",
        });
        return;
      }

      if (!uuidPattern.test(celticsCancelId)) {
        sendJson(response, 400, { error: "The Celtics run ID is invalid." });
        return;
      }

      if (!celtics.manager.cancelRun(celticsCancelId)) {
        sendJson(response, 409, {
          error: "No matching Celtics draft request is running.",
        });
        return;
      }

      sendJson(response, 202, {
        run: celtics.manager.getRun(celticsCancelId),
        message:
          "Cancellation requested. Waiting for the Celtics draft request to stop.",
      });
      return;
    }

    const lookupRunId = request.url?.match(
      /^\/api\/run\/([0-9a-f-]{36})$/,
    )?.[1];

    if (request.method === "GET" && lookupRunId !== undefined) {
      const expectedService = request.headers["x-jarvis-service-id"];
      if (
        expectedService !== undefined &&
        expectedService !== manager.getAdmissionState().serviceId
      ) {
        sendJson(response, 412, {
          error:
            "The workflow service has restarted. Check its current status.",
        });

        return;
      }
      const run = manager.getRun(lookupRunId);
      run
        ? sendJson(response, 200, { run })
        : sendJson(response, 404, {
            error: "The requested workflow run is unavailable.",
          });

      return;
    }

    if (request.method === "POST" && request.url === "/api/run") {
      let parsedBody: CodingSessionRequest | null;

      try {
        const body = await readRequestBody(request);
        parsedBody = parseCodingSessionBody(body);
        if (parsedBody === null) {
          sendJson(response, 400, {
            error:
              "The coding-session request must contain only an optional goal of at most 300 characters.",
          });
          return;
        }
      } catch (error) {
        sendJson(response, 400, {
          error:
            "The coding-session request body could not be read or exceeded 2048 bytes.",
        });
        return;
      }

      if (isShuttingDown()) {
        sendJson(response, 503, {
          error: "The workflow server is shutting down.",
        });
        return;
      }

      const admission = readAdmission(request.headers);
      if (admission === null) {
        sendJson(response, 400, {
          error: "The workflow admission headers are invalid.",
        });
        return;
      }
      if (
        admission &&
        admission.serviceId !== manager.getAdmissionState().serviceId
      ) {
        sendJson(response, 412, {
          error:
            "The workflow service has restarted. Check its current status.",
        });
        return;
      }
      if (
        admission &&
        !manager.getRun(admission.id) &&
        admission.sequence !== manager.getAdmissionState().sequence
      ) {
        const busy = manager.getCurrentRun()?.status === "running";
        sendJson(response, busy ? 409 : 410, {
          error: busy
            ? "A workflow is already running"
            : "The workflow admission has expired. Check its current status.",
        });
        return;
      }
      const run = manager.startRun(admission ?? undefined, parsedBody);
      if (run === undefined) {
        sendJson(response, 409, { error: "A workflow is already running" });
        return;
      }

      sendJson(response, 202, { run });
      return;
    }

    if (request.method === "POST" && request.url === "/api/handoff") {
      if (!handoffStore) {
        sendJson(response, 503, {
          error: "Coding-session handoff storage is unavailable.",
        });
        return;
      }

      let parsedBody: CodingSessionHandoffSaveRequest | null;

      try {
        const body = await readRequestBody(request, 16384);

        parsedBody = parseHandoffSaveBody(body);
        if (parsedBody === null) {
          sendJson(response, 400, {
            error:
              "The handoff request requires content of between 1 and 2000 characters and a valid expected revision.",
          });
          return;
        }

        if (isShuttingDown()) {
          sendJson(response, 503, {
            error: "The workflow server is shutting down.",
          });
          return;
        }
      } catch (error) {
        sendJson(response, 400, {
          error:
            "The handoff request body could not be read or exceeded 16384 bytes.",
        });
        return;
      }

      try {
        const result = await handoffStore.saveIfCurrent(parsedBody);
        if (result.status === "saved") sendJson(response, 200, result.snapshot);
        else sendJson(response, 409, result.snapshot);

        return;
      } catch (error) {
        sendJson(response, 500, {
          error: "The coding-session handoff could not be saved.",
        });
        return;
      }
    }

    const cancelRunId = request.url?.match(
      /^\/api\/run\/([0-9a-f-]{36})\/cancel$/,
    )?.[1];

    if (request.method === "POST" && cancelRunId !== undefined) {
      const admission = readAdmission(request.headers);
      if (admission === null || (admission && admission.id !== cancelRunId)) {
        sendJson(response, 400, {
          error: "The workflow admission headers are invalid.",
        });
        return;
      }
      if (
        admission &&
        admission.serviceId !== manager.getAdmissionState().serviceId
      ) {
        sendJson(response, 412, {
          error:
            "The workflow service has restarted. Check its current status.",
        });
        return;
      }
      const result = admission
        ? manager.cancelAdmission(admission)
        : manager.cancelRun(cancelRunId);
      if (!result) {
        sendJson(response, 409, { error: "No matching workflow is running." });
        return;
      }

      sendJson(response, 202, {
        message: "Cancellation requested. Waiting for the workflow to stop.",
        run: admission
          ? (manager.getRun(admission.id) ?? null)
          : (manager.getCurrentRun() ?? null),
      });
      return;
    }

    sendJson(response, 404, {
      error: "Not found.",
    });
  });
};
