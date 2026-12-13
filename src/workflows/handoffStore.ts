import {
  loadCodingSessionHandoffFile,
  saveCodingSessionHandoffFile,
} from "./handoffStorage.js";
import type { CodingSessionHandoff } from "./handoffTypes.js";
import { parseHandoffContent } from "./handoffValidation.js";

export const createCodingSessionHandoffStore = (filePath: string) => {
  let saveQueue: Promise<void> = Promise.resolve();

  const load = async (): Promise<CodingSessionHandoff | null> => {
    await saveQueue;
    const handoffFile = await loadCodingSessionHandoffFile(filePath);
    return handoffFile.note;
  };

  const save = async (content: unknown): Promise<CodingSessionHandoff> => {
    const parsedContent = parseHandoffContent(content);
    if (!parsedContent) {
      throw new Error(
        "The handoff note must contain between 1 and 2000 characters.",
      );
    }

    const operation = saveQueue.then(async () => {
      const note = {
        content: parsedContent,
        updatedAt: new Date().toISOString(),
      };

      await saveCodingSessionHandoffFile(filePath, { version: 1, note });

      return note;
    });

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

  return { load, save };
};
