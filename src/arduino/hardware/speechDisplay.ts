import { type TimedLcdFrame } from "./speechTiming.js";
import { displayLcdFrame } from "./arduino.js";
import { performance } from "node:perf_hooks";

export const startTimedLcdDisplay = (
  frames: TimedLcdFrame[],
  signal?: AbortSignal,
): (() => void) => {
  const startedAt = performance.now();
  let stopped: boolean = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  };

  const draw = async (index: number): Promise<void> => {
    if (stopped || signal?.aborted) return;

    const frame = frames[index];
    if (!frame) {
      stop();
      return;
    }

    try {
      await displayLcdFrame(frame.top, frame.bottom);
    } catch (error) {
      console.error("Timed LCD display failed:", error);
      stop();
      return;
    }

    if (stopped || signal?.aborted) return;

    const next = frames[index + 1];
    if (!next) {
      stop();
      return;
    }

    const elapsed = performance.now() - startedAt;
    const delay = Math.max(0, next.atSeconds * 1000 - elapsed);
    timer = setTimeout(() => {
      void draw(index + 1);
    }, delay);
  };

  if (signal?.aborted) {
    stop();
    return stop;
  }

  signal?.addEventListener("abort", stop, { once: true });
  void draw(0);

  return stop;
};
