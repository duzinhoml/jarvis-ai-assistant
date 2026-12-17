import { mkdir, readFile, rename, writeFile, unlink } from "node:fs/promises";
import type { CelticsPostReviewFile } from "./reviewTypes.js";
import { parseStoredCelticsPostReviewFile } from "./reviewValidation.js";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export const loadCelticsPostReviewFile = async (
  filePath: string,
): Promise<CelticsPostReviewFile> => {
  let response: string;

  try {
    response = await readFile(filePath, { encoding: "utf8" });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) {
      if (error.code === "ENOENT") return { version: 1, reviews: [] };
    }
    throw error;
  }

  const data: unknown = JSON.parse(response);
  const parsedData = parseStoredCelticsPostReviewFile(data);

  if (parsedData === null)
    throw new Error("The saved Celtics post reviews have an invalid format.");

  return parsedData;
};

export const saveCelticsPostReviewFile = async (
  filePath: string,
  file: CelticsPostReviewFile,
): Promise<void> => {
  const parsedFile = parseStoredCelticsPostReviewFile(file);
  if (!parsedFile) throw new Error("Cannot save invalid Celtics post reviews.");

  await mkdir(dirname(filePath), { recursive: true });
  const stringFile = JSON.stringify(parsedFile);
  const tempFile = join(dirname(filePath), `celtics-reviews-${randomUUID()}`);

  try {
    await writeFile(tempFile, stringFile, { encoding: "utf8" });
    await rename(tempFile, filePath);
  } catch (error) {
    try {
      await unlink(tempFile);
    } finally {
      throw error;
    }
  }
};
