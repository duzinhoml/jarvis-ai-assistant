import { parseStoredCelticsDraft } from "./draftValidation.js";
import { loadCelticsDraftFile, saveCelticsDraftFile } from "./storage.js";
import type {
  CelticsDraftSaveOutcome,
  CelticsFinalScoreDraft,
} from "./types.js";
import { celticsCandidatesAgree } from "./verification.js";

export const createCelticsDraftStore = (filePath: string) => {
  let saveQueue: Promise<void> = Promise.resolve();

  const list = async (): Promise<CelticsFinalScoreDraft[]> => {
    await saveQueue;
    const file = await loadCelticsDraftFile(filePath);
    return file.drafts;
  };

  const getById = async (
    id: string,
  ): Promise<CelticsFinalScoreDraft | undefined> => {
    const drafts = await list();
    const matchedDraft = drafts.find((draft) => {
      return draft.id === id;
    });

    return matchedDraft;
  };

  const saveIfNew = async (
    input: unknown,
    signal?: AbortSignal,
  ): Promise<CelticsDraftSaveOutcome> => {
    signal?.throwIfAborted();

    const parsedDraft = parseStoredCelticsDraft(input);
    if (parsedDraft === null)
      throw new Error("Cannot store an invalid Celtics draft.");

    const operation = saveQueue.then(
      async (): Promise<CelticsDraftSaveOutcome> => {
        signal?.throwIfAborted();

        const file = await loadCelticsDraftFile(filePath);

        signal?.throwIfAborted();

        const matchedDraft = file.drafts.find((draft) => {
          return draft.id === parsedDraft.id;
        });

        if (matchedDraft) {
          const outcome = celticsCandidatesAgree(
            matchedDraft.game,
            parsedDraft.game,
          );

          if (outcome)
            return { status: "existing", draft: structuredClone(matchedDraft) };
          else
            return {
              status: "source_changed",
              draft: structuredClone(matchedDraft),
            };
        }

        file.drafts.push(parsedDraft);
        await saveCelticsDraftFile(filePath, file);
        return { status: "created", draft: structuredClone(parsedDraft) };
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

  return { list, getById, saveIfNew };
};
