import { type NativePlaybackEvent } from "./microphone.js";

type PendingStreamAcknowledgment = {
  expectedType: "streamReady" | "streamChunkAccepted";
  resolve: (event: NativePlaybackEvent) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
};

export const createStreamAcknowledgmentTracker = () => {
  const pending = new Map<number, PendingStreamAcknowledgment>();
  const handleEvent = (event: NativePlaybackEvent): boolean => {
    const pendingEntry = pending.get(event.id);

    if (!pendingEntry) return false;
    if (event.type === "playbackError") {
      return fail(event.id, new Error(event.message));
    }
    if (event.type === "playbackStopped" || event.type === "playbackFinished") {
      return fail(
        event.id,
        new Error(
          "Native playback ended before the expected stream acknowledgment.",
        ),
      );
    }

    if (event.type !== pendingEntry.expectedType) return false;

    pending.delete(event.id);
    clearTimeout(pendingEntry.timeout);
    pendingEntry.resolve(event);

    return true;
  };

  const waitFor = (
    id: number,
    expectedType: PendingStreamAcknowledgment["expectedType"],
  ): Promise<NativePlaybackEvent> => {
    return new Promise<NativePlaybackEvent>((resolve, reject) => {
      if (pending.has(id)) {
        reject(
          new Error(
            "A native stream acknowledgment is already pending for this ID.",
          ),
        );
        return;
      }

      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Native stream acknowledgment timed out."));
      }, 5000);

      pending.set(id, {
        expectedType,
        resolve,
        reject,
        timeout,
      });
    });
  };

  const fail = (id: number, error: Error): boolean => {
    const pendingEntry = pending.get(id);

    if (!pending.has(id)) return false;

    pending.delete(id);
    clearTimeout(pendingEntry?.timeout);
    pendingEntry?.reject(error);

    return true;
  };

  const failAll = (error: Error): void => {
    for (const pendingKey of pending.keys()) {
      fail(pendingKey, error);
    }
  };

  const sendAndWait = async (
    id: number,
    expectedType: PendingStreamAcknowledgment["expectedType"],
    send: () => Promise<void>,
    signal?: AbortSignal,
  ): Promise<NativePlaybackEvent> => {
    if (signal?.aborted) {
      throw new DOMException(
        "Native audio streaming was cancelled.",
        "AbortError",
      );
    }

    if (pending.has(id))
      throw new Error(
        "A native stream acknowledgment is already pending for this ID.",
      );

    const eventPromise = waitFor(id, expectedType);
    const onAbort = () => {
      fail(
        id,
        new DOMException("Native audio streaming was cancelled.", "AbortError"),
      );
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      const [event] = await Promise.all([
        eventPromise,
        Promise.resolve().then(() => {
          if (signal?.aborted) {
            throw new DOMException(
              "Native audio streaming was cancelled.",
              "AbortError",
            );
          }
          return send();
        }),
      ]);

      return event;
    } catch (error) {
      fail(
        id,
        error instanceof Error
          ? error
          : new Error("Native stream command failed."),
      );
      throw error;
    } finally {
      signal?.removeEventListener("abort", onAbort);
    }
  };

  return { handleEvent, waitFor, fail, failAll, sendAndWait };
};
