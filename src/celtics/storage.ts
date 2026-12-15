import { mkdir, readFile, rename, writeFile, unlink } from "node:fs/promises";
import type { CelticsDraftFile } from "./types.js";
import { parseCelticsDraftFile } from "./draftValidation.js";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export const loadCelticsDraftFile = async (
  filePath: string,
): Promise<CelticsDraftFile> => {
  let response: string;

  try {
    response = await readFile(filePath, { encoding: "utf8" });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) {
      if (error.code === "ENOENT") return { version: 1, drafts: [] };
    }
    throw error;
  }

  const data: unknown = JSON.parse(response);
  const parsedData = parseCelticsDraftFile(data);

  if (parsedData === null)
    throw new Error("The saved Celtics drafts have an invalid format.");

  return parsedData;
};

export const saveCelticsDraftFile = async (
  filePath: string,
  file: CelticsDraftFile,
): Promise<void> => {
  const parsedFile = parseCelticsDraftFile(file);
  if (!parsedFile) throw new Error("Cannot save invalid Celtics drafts.");

  await mkdir(dirname(filePath), { recursive: true });
  const stringFile = JSON.stringify(parsedFile);
  const tempFile = join(dirname(filePath), `celtics-drafts-${randomUUID()}`);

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
