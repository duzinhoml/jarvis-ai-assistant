import { readFile } from "node:fs/promises";
import type { CodingSessionHandoffFile } from "./handoffTypes.js";
import { parseCodingSessionHandoffFile } from "./handoffValidation.js";
import { mkdir, writeFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

export const loadCodingSessionHandoffFile = async (
  filePath: string,
): Promise<CodingSessionHandoffFile> => {
  let response: string;

  try {
    response = await readFile(filePath, { encoding: "utf8" });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) {
      if (error.code === "ENOENT") return { version: 1, note: null };
    }
    throw error;
  }

  const data: unknown = JSON.parse(response);
  const parsedData = parseCodingSessionHandoffFile(data);

  if (parsedData === null)
    throw new Error("The saved coding-session handoff has an invalid format.");

  return parsedData;
};

export const saveCodingSessionHandoffFile = async (
  filePath: string,
  file: CodingSessionHandoffFile,
): Promise<void> => {
  const parsedFile = parseCodingSessionHandoffFile(file);

  if (!parsedFile)
    throw new Error("Cannot save an invalid coding-session handoff file.");

  await mkdir(dirname(filePath), { recursive: true });
  const stringFile = JSON.stringify(parsedFile);
  const tempFile = join(dirname(filePath), `handoff-${randomUUID()}`);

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
