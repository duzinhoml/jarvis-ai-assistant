import { randomBytes } from "node:crypto";
import {
  loadCelticsPostReviewFile,
  saveCelticsPostReviewFile,
} from "./reviewStorage.js";
import type { CelticsPostReview } from "./reviewTypes.js";

export type CelticsPostReviewSaveRequest = {
  draftId: string;
  imageSha256: string;
  caption: string;
  sourceCaption?: string;
  expectedRevision: string | null;
};

export type CelticsPostReviewDecisionRequest = {
  draftId: string;
  status: "approved" | "needs_review";
  expectedRevision: string;
};

export type CelticsPostReviewSaveOutcome =
  | { status: "saved" | "existing"; review: CelticsPostReview }
  | { status: "conflict"; review: CelticsPostReview | null };

export type CelticsPostReviewDecisionOutcome =
  CelticsPostReviewSaveOutcome | { status: "not_found" };

const isRevision = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

const parseSaveRequest = (
  input: unknown,
): CelticsPostReviewSaveRequest | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const request = input as Record<string, unknown>;
  if (
    (Object.keys(request).length !== 4 && Object.keys(request).length !== 5) ||
    Object.keys(request).some(
      (k) =>
        ![
          "draftId",
          "imageSha256",
          "caption",
          "sourceCaption",
          "expectedRevision",
        ].includes(k),
    ) ||
    (request.sourceCaption !== undefined &&
      (typeof request.sourceCaption !== "string" ||
        !request.sourceCaption.trim() ||
        request.sourceCaption.length > 2200)) ||
    typeof request.draftId !== "string" ||
    !/^espn-[0-9]+$/.test(request.draftId) ||
    typeof request.imageSha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(request.imageSha256) ||
    typeof request.caption !== "string" ||
    !request.caption.trim().length ||
    request.caption.length > 2200 ||
    (request.expectedRevision !== null && !isRevision(request.expectedRevision))
  ) {
    return null;
  }
  return {
    draftId: request.draftId,
    imageSha256: request.imageSha256,
    caption: request.caption,
    ...(typeof request.sourceCaption === "string"
      ? { sourceCaption: request.sourceCaption }
      : {}),
    expectedRevision: request.expectedRevision,
  };
};

const parseDecisionRequest = (
  input: unknown,
): CelticsPostReviewDecisionRequest | null => {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const request = input as Record<string, unknown>;
  if (
    Object.keys(request).length !== 3 ||
    typeof request.draftId !== "string" ||
    !/^espn-[0-9]+$/.test(request.draftId) ||
    (request.status !== "approved" && request.status !== "needs_review") ||
    !isRevision(request.expectedRevision)
  ) {
    return null;
  }
  return {
    draftId: request.draftId,
    status: request.status,
    expectedRevision: request.expectedRevision,
  };
};

export const createCelticsPostReviewStore = (filePath: string) => {
  let saveQueue: Promise<void> = Promise.resolve();

  const list = async (): Promise<CelticsPostReview[]> => {
    await saveQueue;
    const file = await loadCelticsPostReviewFile(filePath);
    return file.reviews;
  };

  const getByDraftId = async (
    draftId: string,
  ): Promise<CelticsPostReview | undefined> => {
    const reviews = await list();
    const matchedReview = reviews.find((review) => {
      return review.draftId === draftId;
    });

    return matchedReview;
  };

  const saveForReview = async (
    input: unknown,
    signal?: AbortSignal,
  ): Promise<CelticsPostReviewSaveOutcome> => {
    signal?.throwIfAborted();
    const parsedRequest = parseSaveRequest(input);
    if (parsedRequest === null)
      throw new Error(
        "A valid post image, caption, draft ID, and expected revision are required.",
      );

    const operation = saveQueue.then(
      async (): Promise<CelticsPostReviewSaveOutcome> => {
        signal?.throwIfAborted();
        const file = await loadCelticsPostReviewFile(filePath);
        signal?.throwIfAborted();

        const matchedReview = file.reviews.find((review) => {
          return review.draftId === parsedRequest.draftId;
        });

        if (
          (matchedReview?.revision ?? null) !== parsedRequest.expectedRevision
        ) {
          return {
            status: "conflict",
            review: matchedReview ? structuredClone(matchedReview) : null,
          };
        }

        if (
          matchedReview &&
          matchedReview.imageSha256 === parsedRequest.imageSha256 &&
          matchedReview.caption === parsedRequest.caption &&
          (matchedReview.sourceCaption ?? null) ===
            (parsedRequest.sourceCaption ?? null)
        ) {
          return { status: "existing", review: structuredClone(matchedReview) };
        }

        const review: CelticsPostReview = {
          draftId: parsedRequest.draftId,
          imageSha256: parsedRequest.imageSha256,
          caption: parsedRequest.caption,
          ...(parsedRequest.sourceCaption
            ? { sourceCaption: parsedRequest.sourceCaption }
            : {}),
          status: "awaiting_review",
          revision: randomBytes(32).toString("hex"),
          updatedAt: new Date().toISOString(),
        };

        if (matchedReview)
          file.reviews[file.reviews.indexOf(matchedReview)] = review;
        else file.reviews.push(review);

        signal?.throwIfAborted();
        await saveCelticsPostReviewFile(filePath, file);
        return { status: "saved", review: structuredClone(review) };
      },
    );

    saveQueue = operation.then(
      () => {
        return undefined;
      },
      () => {
        return undefined;
      },
    );

    return operation;
  };

  const setStatusIfCurrent = async (
    input: unknown,
    signal?: AbortSignal,
  ): Promise<CelticsPostReviewDecisionOutcome> => {
    signal?.throwIfAborted();
    const parsedRequest = parseDecisionRequest(input);
    if (parsedRequest === null)
      throw new Error(
        "A valid review decision, draft ID, and expected revision are required.",
      );

    const operation = saveQueue.then(
      async (): Promise<CelticsPostReviewDecisionOutcome> => {
        signal?.throwIfAborted();
        const file = await loadCelticsPostReviewFile(filePath);
        signal?.throwIfAborted();

        const matchedReview = file.reviews.find((review) => {
          return review.draftId === parsedRequest.draftId;
        });

        if (!matchedReview) return { status: "not_found" };
        if (matchedReview.revision !== parsedRequest.expectedRevision) {
          return { status: "conflict", review: structuredClone(matchedReview) };
        }
        if (matchedReview.status === parsedRequest.status) {
          return { status: "existing", review: structuredClone(matchedReview) };
        }

        const review: CelticsPostReview = {
          ...matchedReview,
          status: parsedRequest.status,
          revision: randomBytes(32).toString("hex"),
          updatedAt: new Date().toISOString(),
        };
        file.reviews[file.reviews.indexOf(matchedReview)] = review;

        signal?.throwIfAborted();
        await saveCelticsPostReviewFile(filePath, file);
        return { status: "saved", review: structuredClone(review) };
      },
    );

    saveQueue = operation.then(
      () => {
        return undefined;
      },
      () => {
        return undefined;
      },
    );

    return operation;
  };

  const saveCaptionIfCurrent = (input: {
    draftId: string;
    caption: string;
    expectedRevision: string;
  }): Promise<CelticsPostReviewDecisionOutcome> => {
    if (
      !input ||
      Object.keys(input).length !== 3 ||
      !/^espn-\d+$/.test(input.draftId) ||
      typeof input.caption !== "string" ||
      !input.caption.trim() ||
      input.caption.length > 2200 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input.caption) ||
      !isRevision(input.expectedRevision)
    )
      return Promise.reject(
        new Error(
          "A caption of 1–2200 characters and current review revision are required.",
        ),
      );
    const operation = saveQueue.then(
      async (): Promise<CelticsPostReviewDecisionOutcome> => {
        const file = await loadCelticsPostReviewFile(filePath);
        const current = file.reviews.find((r) => r.draftId === input.draftId);
        if (!current) return { status: "not_found" };
        if (current.revision !== input.expectedRevision)
          return { status: "conflict", review: structuredClone(current) };
        if (current.caption === input.caption)
          return { status: "existing", review: structuredClone(current) };
        const review: CelticsPostReview = {
          ...current,
          sourceCaption: current.sourceCaption ?? current.caption,
          caption: input.caption,
          status: "awaiting_review",
          revision: randomBytes(32).toString("hex"),
          updatedAt: new Date().toISOString(),
        };
        file.reviews[file.reviews.indexOf(current)] = review;
        await saveCelticsPostReviewFile(filePath, file);
        return { status: "saved", review: structuredClone(review) };
      },
    );
    saveQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  };

  return {
    list,
    getByDraftId,
    saveForReview,
    setStatusIfCurrent,
    saveCaptionIfCurrent,
  };
};
