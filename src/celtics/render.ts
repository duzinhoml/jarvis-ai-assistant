import { spawn } from "node:child_process";
import {
  celticsRendererPythonPath,
  celticsRendererWorkerPath,
} from "./config.js";
import { buildCanvaGameText } from "../canva/scorecard.js";
import type { CelticsRenderInput, CelticsRenderOutput } from "./renderTypes.js";
import { validateCelticsPostImage } from "./reviewImage.js";

export const renderCelticsPost = async (
  input: CelticsRenderInput,
  signal?: AbortSignal,
): Promise<CelticsRenderOutput> => {
  const text = buildCanvaGameText(input.draft.game);

  const request = {
    photoPath: input.photoPath,
    text: {
      boston: text.boston,
      opponent: text.opponent,
      nickname: text.nickname,
      date: text.date,
      status: text.status,
    },
  };

  signal?.throwIfAborted();

  return new Promise<CelticsRenderOutput>((resolve, reject) => {
    const child = spawn(
      celticsRendererPythonPath,
      ["-B", celticsRendererWorkerPath],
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
      fail(
        new DOMException("Celtics post rendering was cancelled.", "AbortError"),
      );
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;

      outputBytes += chunk.length;
      if (outputBytes > 10_485_760) {
        fail(new Error("The rendered Celtics post exceeded the 10 MB limit."));
        return;
      }

      chunks.push(chunk);
    });

    child.on("error", () => {
      fail(
        new Error("The Celtics renderer could not start or receive game data."),
      );
    });

    child.stdin.on("error", () => {
      fail(
        new Error("The Celtics renderer could not start or receive game data."),
      );
    });

    child.stderr.resume();

    child.on("close", (code) => {
      if (settled) return;

      if (code !== 0) {
        fail(
          new Error(
            "The Celtics post could not be rendered. Check the game data, photo, and renderer setup.",
          ),
        );

        return;
      }

      try {
        const png = Buffer.concat(chunks);
        validateCelticsPostImage(png);
        settled = true;
        cleanup();
        resolve({ png });
      } catch (error) {
        fail(new Error("The Celtics renderer returned an invalid post image."));
      }
    });

    timeout = setTimeout(() => {
      fail(new Error("The Celtics renderer timed out. Please try again."));
    }, 30_000);

    signal?.addEventListener("abort", onAbort, { once: true });

    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      child.stdin.end(JSON.stringify(request));
    } catch (error) {
      fail(
        new Error("The Celtics renderer could not start or receive game data."),
      );
    }
  });
};
