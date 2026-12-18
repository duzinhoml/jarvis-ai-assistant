import type {
  CelticsWatcherDependencies,
  CelticsWatcherStatus,
} from "./watcherTypes.js";

export const createCelticsWatcher = (
  dependencies: CelticsWatcherDependencies,
) => {
  if (
    !Number.isInteger(dependencies.intervalMs) ||
    dependencies.intervalMs < 1000 ||
    dependencies.intervalMs > 2_147_483_647
  ) {
    throw new Error(
      "The watcher interval must be a whole number between 1000 and 2147483647 milliseconds.",
    );
  }

  let status: CelticsWatcherStatus = {
    enabled: false,
    checking: false,
    lastCheckedAt: null,
    readyDraftId: null,
    message: "The Celtics watcher is off.",
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let activeController: AbortController | undefined;
  let generation: number = 0;

  const clearTimer = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const isCurrentToken = (token: number, controller: AbortController) => {
    return (
      status.enabled &&
      token === generation &&
      activeController === controller &&
      !controller.signal.aborted
    );
  };

  const scheduleNext = (token: number) => {
    if (!status.enabled || token !== generation) return;

    clearTimer();
    timer = setTimeout(() => {
      timer = undefined;
      void checkOnce(token);
    }, dependencies.intervalMs);
    timer.unref();
  };

  const checkOnce = async (token: number) => {
    if (!status.enabled || token !== generation || activeController) return;

    const controller = new AbortController();
    activeController = controller;

    status.checking = true;
    status.message = "Checking for a verified Celtics final score...";

    try {
      const outcome = await dependencies.check(controller.signal);
      if (!isCurrentToken(token, controller)) return;

      status.lastCheckedAt = new Date(dependencies.now()).toISOString();

      switch (outcome.status) {
        case "created":
        case "existing":
          status.readyDraftId = outcome.draft.id;
          status.message =
            "A verified Celtics draft is ready for photo selection. Review the game date before preparing a post.";
          break;
        case "source_changed":
          status.readyDraftId = null;
          status.message =
            "The source differs from the saved draft. Review the saved game and source before preparing a post; the draft was not overwritten.";
          break;
        case "not_found":
          status.readyDraftId = null;
          status.message =
            "No completed Celtics game was found. The watcher will check again.";
          break;
        case "unverified":
          status.readyDraftId = null;
          status.message =
            "The final score could not be verified. No new draft was created; the watcher will check again.";
          break;
      }
    } catch (error) {
      if (!isCurrentToken(token, controller)) return;
      status.lastCheckedAt = new Date(dependencies.now()).toISOString();
      status.message =
        "The Celtics check could not be completed. The watcher will retry. A draft may already have been saved; check saved drafts.";
    } finally {
      if (activeController === controller) {
        activeController = undefined;
        status.checking = false;
        scheduleNext(generation);
      }
    }
  };

  const start = () => {
    if (status.enabled) return;
    generation++;
    status.enabled = true;
    clearTimer();
    status.message = "The Celtics watcher is enabled. Waiting for a check.";
    void checkOnce(generation);
  };

  const stop = () => {
    status.enabled = false;
    generation++;
    clearTimer();
    activeController?.abort();
    status.message = "The Celtics watcher is off.";
  };

  const getStatus = () => structuredClone(status);

  return { start, stop, getStatus };
};
