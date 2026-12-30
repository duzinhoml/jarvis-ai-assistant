import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { celticsRendererPythonPath } from "../../celtics/config.js";
import { validateCelticsPostImage } from "../../celtics/reviewImage.js";
export function instagramJpeg(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  validateCelticsPostImage(bytes);
  return new Promise((resolve, reject) => {
    const child = spawn(
      celticsRendererPythonPath,
      [
        "-B",
        fileURLToPath(
          new URL("../../celtics/renderer/publish_image.py", import.meta.url),
        ),
      ],
      { stdio: "pipe" },
    );
    let done = false,
      total = 0;
    const chunks: Buffer[] = [];
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (error) {
        child.kill("SIGKILL");
        reject(error);
      } else resolve(Buffer.concat(chunks));
    };
    const abort = () => finish(new Error("Image conversion cancelled."));
    const timer = setTimeout(
      () => finish(new Error("Image conversion timed out.")),
      15000,
    );
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > 8388608)
        finish(new Error("Image exceeds Instagram size limit."));
      else chunks.push(chunk);
    });
    child.stderr.resume();
    child.on("error", () => finish(new Error("Image converter unavailable.")));
    child.stdin.on("error", () =>
      finish(new Error("Image converter unavailable.")),
    );
    child.on("close", (code) =>
      finish(
        code === 0 && total > 0
          ? undefined
          : new Error("Use a complete opaque post image before publishing."),
      ),
    );
    if (signal?.aborted) abort();
    else child.stdin.end(bytes);
  });
}
