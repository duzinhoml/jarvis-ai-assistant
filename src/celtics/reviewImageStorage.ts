import { link, mkdir, open, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  getCelticsPostImageHash,
  validateCelticsPostImage,
} from "./reviewImage.js";

export type CelticsPostImageSaveOutcome = {
  status: "created" | "existing";
  imageSha256: string;
};

const hasCode = (error: unknown, code: string): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === code;

export const getCelticsPostImagePath = (
  directory: string,
  imageSha256: string,
): string => {
  if (!/^[a-f0-9]{64}$/.test(imageSha256)) {
    throw new Error("The post image identifier is invalid.");
  }
  return join(directory, `${imageSha256}.png`);
};

export const loadCelticsPostImage = async (
  directory: string,
  imageSha256: string,
): Promise<Buffer | undefined> => {
  const path = getCelticsPostImagePath(directory, imageSha256);
  let file: Awaited<ReturnType<typeof open>>;
  try {
    file = await open(path, "r");
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }

  try {
    const info = await file.stat();
    if (!info.isFile() || info.size === 0 || info.size > 10_485_760) {
      throw new Error("The saved post image is invalid or too large.");
    }

    const buffer = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(
        buffer,
        length,
        buffer.length - length,
        null,
      );
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== info.size)
      throw new Error("The saved post image changed while it was being read.");
    const bytes = buffer.subarray(0, length);
    if (getCelticsPostImageHash(bytes) !== imageSha256) {
      throw new Error("The saved post image does not match its identifier.");
    }
    validateCelticsPostImage(bytes);
    return bytes;
  } finally {
    await file.close();
  }
};

export const saveCelticsPostImage = async (
  directory: string,
  input: Uint8Array,
): Promise<CelticsPostImageSaveOutcome> => {
  validateCelticsPostImage(input);
  const bytes = Buffer.from(input);
  const imageSha256 = getCelticsPostImageHash(bytes);
  const path = getCelticsPostImagePath(directory, imageSha256);

  const existing = await loadCelticsPostImage(directory, imageSha256);
  if (existing) return { status: "existing", imageSha256 };

  await mkdir(directory, { recursive: true });
  const tempFile = join(directory, `celtics-post-${randomUUID()}.tmp`);
  let tempCreated = false;
  try {
    const file = await open(tempFile, "wx", 0o600);
    tempCreated = true;
    try {
      await file.writeFile(bytes);
    } finally {
      await file.close();
    }
    try {
      await link(tempFile, path);
    } catch (error) {
      if (!hasCode(error, "EEXIST")) throw error;
      const winner = await loadCelticsPostImage(directory, imageSha256);
      if (!winner)
        throw new Error("The saved post image could not be confirmed.");
      return { status: "existing", imageSha256 };
    }
    return { status: "created", imageSha256 };
  } finally {
    if (tempCreated) await unlink(tempFile);
  }
};
