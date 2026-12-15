import { fetchCelticsSchedule, fetchEspnScoreboard } from "./source.js";
import { createCelticsDraftStore } from "./store.js";
import { draftLatestCelticsFinal } from "./workflow.js";

export const createCelticsDraftService = (filePath: string) => {
  const store = createCelticsDraftStore(filePath);

  const run = (signal?: AbortSignal) => {
    return draftLatestCelticsFinal(
      {
        verification: {
          fetchSchedule: fetchCelticsSchedule,
          fetchScoreboard: fetchEspnScoreboard,
          now: Date.now,
        },
        saveDraft: store.saveIfNew,
      },
      signal,
    );
  };

  return { run, list: store.list, getById: store.getById };
};
