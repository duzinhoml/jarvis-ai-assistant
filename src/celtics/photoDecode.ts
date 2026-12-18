import { spawn } from "node:child_process";
import {
  celticsRendererPythonPath,
  celticsPhotoDecoderWorkerPath,
} from "./config.js";
import { readPngDimensions } from "./reviewImage.js";
import type { CelticsDecodedPhoto } from "./photoTypes.js";
import { PNG } from "pngjs";

export const decodeCelticsPhoto = async (
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<CelticsDecodedPhoto> => {
  signal?.throwIfAborted();
  if (!bytes.byteLength || bytes.byteLength > 10_485_760)
    throw new Error("The photo is empty or exceeds the 10 MB limit.");

  return new Promise<CelticsDecodedPhoto>((resolve, reject) => {
    const child = spawn(
      celticsRendererPythonPath,
      ["-B", celticsPhotoDecoderWorkerPath],
      {
        stdio: "pipe",
      },
    );

    const chunks: Buffer[] = [];
    let outputBytes: number = 0;
    let settled: boolean = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    };

    const fail = (error: Error) => {
      if (settled) return;

      settled = true;
      cleanup();
      child.kill("SIGKILL");
      reject(error);
    };

    const onAbort = () => {
      fail(new DOMException("Photo decoding was cancelled.", "AbortError"));
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;

      outputBytes += chunk.length;
      if (outputBytes > 10_485_760) {
        fail(new Error("The decoded photo exceeded the 10 MB limit."));
        return;
      }

      chunks.push(chunk);
    });

    child.on("error", () => {
      fail(
        new Error("The photo decoder could not start or receive image data."),
      );
    });

    child.stdin.on("error", () => {
      fail(
        new Error("The photo decoder could not start or receive image data."),
      );
    });

    child.stderr.resume();

    child.on("close", (code) => {
      if (settled) return;

      if (code !== 0) {
        fail(
          new Error(
            "The photo could not be decoded within the supported format and size limits.",
          ),
        );

        return;
      }

      try {
        const png = Buffer.concat(chunks);
        const dimensions = readPngDimensions(png);
        if (
          dimensions === null ||
          dimensions.height > 16_384 ||
          dimensions.width > 16_384 ||
          dimensions.height * dimensions.width > 40_000_000
        ) {
          throw new Error(
            "The decoded photo dimensions are invalid or too large.",
          );
        }

        PNG.sync.read(png, { checkCRC: true });
        settled = true;
        cleanup();
        resolve({
          bytes: png,
          contentType: "image/png",
          width: dimensions.width,
          height: dimensions.height,
        });
      } catch (error) {
        fail(new Error("The photo decoder returned an invalid PNG."));
      }
    });

    timeout = setTimeout(() => {
      fail(new Error("Photo decoding timed out. Please try again."));
    }, 30_000);

    signal?.addEventListener("abort", onAbort, { once: true });

    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      child.stdin.end(bytes);
    } catch (error) {
      fail(
        new Error("The photo decoder could not start or receive image data."),
      );
    }
  });
};
