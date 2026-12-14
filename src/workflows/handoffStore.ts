import { getHandoffRevision } from "./handoffRevision.js";
import {
  loadCodingSessionHandoffFile,
  saveCodingSessionHandoffFile,
} from "./handoffStorage.js";
import type {
  CodingSessionHandoff,
  CodingSessionHandoffSaveResult,
  CodingSessionHandoffSnapshot,
} from "./handoffTypes.js";
import { parseHandoffSaveRequest } from "./handoffValidation.js";

export const createCodingSessionHandoffStore = (filePath: string) => {
  let saveQueue: Promise<void> = Promise.resolve();

  const load = async (): Promise<CodingSessionHandoff | null> => {
    await saveQueue;
    const handoffFile = await loadCodingSessionHandoffFile(filePath);
    return handoffFile.note;
  };

  const loadSnapshot = async (): Promise<CodingSessionHandoffSnapshot> => {
    const note = await load();
    return { note, revision: getHandoffRevision(note) };
  };

  const saveIfCurrent = async (
    input: unknown,
  ): Promise<CodingSessionHandoffSaveResult> => {
    const validatedInput = parseHandoffSaveRequest(input);
    if (!validatedInput) {
      throw new Error(
        "A valid handoff note and expected revision are required.",
      );
    }

    const operation = saveQueue.then(
      async (): Promise<CodingSessionHandoffSaveResult> => {
        const file = await loadCodingSessionHandoffFile(filePath);
        const snapshot = {
          note: file.note,
          revision: getHandoffRevision(file.note),
        };

        if (snapshot.revision !== validatedInput.expectedRevision) {
          return { status: "conflict", snapshot };
        }

        const note = {
          content: validatedInput.content,
          updatedAt: new Date().toISOString(),
        };

        await saveCodingSessionHandoffFile(filePath, { version: 1, note });
        const updatedSnapshot = { note, revision: getHandoffRevision(note) };

        return { status: "saved", snapshot: updatedSnapshot };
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

  return { load, loadSnapshot, saveIfCurrent };
};
