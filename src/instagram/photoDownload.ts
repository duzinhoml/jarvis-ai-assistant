import { parseInstagramImageUrl } from "../celtics/photoValidation.js";
import { isPngSignature } from "../celtics/reviewImage.js";

export type InstagramPhotoDownloadOutcome =
  | {
      status: "available";
      bytes: Uint8Array;
      contentType: "image/png" | "image/jpeg";
    }
  | { status: "unavailable" };

const MAX_PHOTO_BYTES = 10_485_760;

export const downloadInstagramPhoto = async (
  imageUrl: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<InstagramPhotoDownloadOutcome> => {
  signal?.throwIfAborted();

  const url = parseInstagramImageUrl(imageUrl);
  if (url === null) return { status: "unavailable" };

  const timeoutSignal = AbortSignal.timeout(10_000);
  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  try {
    const response = await fetcher(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      signal: requestSignal,
      headers: {
        Accept: "image/jpeg, image/png",
      },
    });

    signal?.throwIfAborted();
    if (!response.ok || response.body === null) {
      await response.body?.cancel();
      return { status: "unavailable" };
    }

    const contentType = response.headers
      .get("content-type")
      ?.split(";")[0]
      ?.trim()
      .toLowerCase();

    if (contentType !== "image/jpeg" && contentType !== "image/png") {
      await response.body.cancel();
      return { status: "unavailable" };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes: number = 0;

    try {
      while (true) {
        requestSignal.throwIfAborted();
        const { done, value } = await reader.read();
        requestSignal.throwIfAborted();

        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_PHOTO_BYTES) return { status: "unavailable" };
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }

    if (!totalBytes) return { status: "unavailable" };
    const bytes = Buffer.concat(chunks, totalBytes);

    if (contentType === "image/png" && !isPngSignature(bytes))
      return { status: "unavailable" };

    if (
      contentType === "image/jpeg" &&
      (bytes.length < 3 ||
        bytes[0] !== 255 ||
        bytes[1] !== 216 ||
        bytes[2] !== 255)
    ) {
      return { status: "unavailable" };
    }

    return { status: "available", bytes, contentType };
  } catch (error) {
    signal?.throwIfAborted();
    return { status: "unavailable" };
  }
};
