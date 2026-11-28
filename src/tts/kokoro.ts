import { execFile, type ChildProcess } from "node:child_process";
import { unlink } from "node:fs/promises";
import { iterateSpeechChunks } from "./streamText.js";
import { Worker } from "node:worker_threads";
import { resolve } from "node:path";

type NativePlayback = {
  play: (path: string) => Promise<void>;
  stop: () => Promise<void>;
  stream?: (
    data: AsyncIterable<Uint8Array>,
    signal?: AbortSignal,
    onPlaybackRequested?: () => void,
  ) => Promise<void>;
};

let nativePlayback: NativePlayback | null = null;

export const configureNativePlayback = (
  playback: NativePlayback | null,
): void => {
  nativePlayback = playback;
};

let activePlayback: ChildProcess | null = null;
let interruptPlayback: (() => void) | null = null;
let speechSession = 0;
let activeStreamController: AbortController | null = null;

const kokoroWorker = new Worker(
  new URL("../../dist/tts/kokoroWorker.js", import.meta.url),
);

kokoroWorker.on("message", (message) => {
  if (message.type === "generated") {
    const pending = pendingRequests.get(message.requestId);
    if (pending) {
      pending.resolve(message.output);
      pendingRequests.delete(message.requestId);
    } else {
      console.warn("Orphaned Kokoro WAV file:", message.output);
      unlink(message.output).catch((error) =>
        console.error("Failed to delete orphaned Kokoro WAV:", error),
      );
    }
  }

  if (message.type === "error") {
    const pending = pendingRequests.get(message.requestId);
    if (pending) {
      pending.reject(new Error(message.message));
      pendingRequests.delete(message.requestId);
    }
  }
});

kokoroWorker.on("error", (error) => {
  console.error(error);

  workerAvailable = false;

  for (const request of pendingRequests.values()) {
    request.reject(error instanceof Error ? error : new Error(String(error)));
  }

  pendingRequests.clear();
});

kokoroWorker.on("exit", (exitCode) => {
  if (exitCode === 0) console.log("Kokoro worker stopped.");
  else console.error("Kokoro worker exited with code:", exitCode);

  workerAvailable = false;
  workerExited = true;

  const error = new Error(`Worker exited with code: ${exitCode}`);
  for (const request of pendingRequests.values()) {
    request.reject(error);
  }

  pendingRequests.clear();
});

let workerAvailable: boolean = true;
let workerExited: boolean = false;

let nextRequestId: number = 0;

type PendingRequest = {
  resolve: (output: string) => void;
  reject: (error: Error) => void;
};
const pendingRequests = new Map<number, PendingRequest>();

type PreparedSpeechChunk =
  | { ok: true; output: string }
  | { ok: false; error: unknown };

const prepareSpeechChunk = async (
  text: string,
  generateAudio: SpeechAudioGenerator = generateWorkerAudio,
): Promise<PreparedSpeechChunk> => {
  try {
    const result = await generateAudio(text);
    return { ok: true, output: result };
  } catch (error) {
    return { ok: false, error };
  }
};

export const generateWorkerAudio = async (text: string): Promise<string> => {
  if (!workerAvailable) throw new Error("Kokoro worker is unavailable");

  const requestId = ++nextRequestId;

  return new Promise<string>((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });

    try {
      kokoroWorker.postMessage({ type: "generate", requestId, text });
    } catch (error) {
      pendingRequests.delete(requestId);
      throw error;
    }
  });
};

const discardPreparedChunk = async (
  preparation: Promise<PreparedSpeechChunk | null>,
): Promise<void> => {
  try {
    const result = await preparation;

    if (result !== null && result.ok) await unlink(result.output);
  } catch (error) {
    console.error("Failed to delete unused prefetched Kokoro audio.");
  }
};

const prepareNextSpeechChunk = async (
  chunks: AsyncIterator<string>,
  generateAudio: SpeechAudioGenerator,
  currentSession: number,
): Promise<PreparedSpeechChunk | null> => {
  try {
    if (currentSession !== speechSession) return null;

    const next = await chunks.next();

    if (currentSession !== speechSession) return null;

    if (next.done) return null;
    console.log("Processing chunk:", next.value);

    return prepareSpeechChunk(next.value, generateAudio);
  } catch (error) {
    return { ok: false, error };
  }
};

const closeSpeechChunks = async (
  chunks: AsyncIterator<string>,
): Promise<void> => {
  try {
    await chunks.return?.();
  } catch (error) {
    console.error("Failed to close speech input.");
  }
};

export type SpeechAudioGenerator = (text: string) => Promise<string>;

export type SpeechAudioStreamer = (
  text: string,
  signal: AbortSignal,
) => AsyncIterable<Uint8Array>;

export const playGeneratedSpeech = async (
  text: string | AsyncIterable<string>,
  generateAudio: SpeechAudioGenerator,
  onPlaybackRequested?: () => void,
): Promise<boolean> => {
  const currentSession = ++speechSession;

  const chunks = iterateSpeechChunks(text);
  let pendingPreparation: Promise<PreparedSpeechChunk | null> | null = null;

  try {
    while (true) {
      if (currentSession !== speechSession) return false;

      let prepared: PreparedSpeechChunk | null =
        pendingPreparation !== null
          ? await pendingPreparation
          : await prepareNextSpeechChunk(chunks, generateAudio, currentSession);

      pendingPreparation = null;

      if (prepared === null) break;

      if (!prepared.ok) {
        if (currentSession !== speechSession) return false;
        throw prepared.error;
      }
      const output = prepared.output;

      if (currentSession !== speechSession) {
        try {
          await unlink(output);
        } catch (error) {
          console.error("Failed to delete Kokoro audio:", error);
        }

        return false;
      }

      pendingPreparation = prepareNextSpeechChunk(
        chunks,
        generateAudio,
        currentSession,
      );

      try {
        const playback = nativePlayback;
        if (playback) {
          try {
            onPlaybackRequested?.();
            await playback.play(resolve(output));
          } catch (error) {
            if (currentSession !== speechSession) return false;
            throw error;
          }

          continue;
        }

        await new Promise<void>((resolve, reject) => {
          let wasInterrupted = false;

          onPlaybackRequested?.();
          const child = execFile("afplay", [output]);
          activePlayback = child;

          interruptPlayback = () => {
            wasInterrupted = true;
            child.kill("SIGTERM");
          };

          child.on("close", (code, signal) => {
            if (activePlayback === child) {
              activePlayback = null;
              interruptPlayback = null;
            }

            if (wasInterrupted || signal === "SIGINT") resolve();
            else if (code === 0) resolve();
            else
              reject(
                new Error(`afplay exited with code ${code}, signal ${signal}`),
              );
          });

          child.on("error", (error) => {
            if (activePlayback === child) {
              activePlayback = null;
              interruptPlayback = null;
            }

            if (wasInterrupted) resolve();
            else reject(error);
          });
        });
      } finally {
        try {
          await unlink(output);
        } catch (error) {
          console.error("Failed to delete Kokoro audio:", error);
        }
      }
    }
  } finally {
    if (pendingPreparation) void discardPreparedChunk(pendingPreparation);
    void closeSpeechChunks(chunks);
  }

  return currentSession === speechSession;
};

export const playStreamedSpeech = async (
  text: string | AsyncIterable<string>,
  generateAudio: SpeechAudioStreamer,
  onPlaybackRequested?: () => void,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (signal?.aborted) return false;

  const playback = nativePlayback;
  if (!playback?.stream)
    throw new Error("Native audio streaming is unavailable.");

  if (activeStreamController) activeStreamController.abort();

  const controller = new AbortController();
  activeStreamController = controller;

  const currentSession: number = ++speechSession;
  const requestSignal = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;

  const generatePCM = async function* (): AsyncGenerator<Uint8Array> {
    for await (const chunk of iterateSpeechChunks(text, requestSignal)) {
      if (requestSignal.aborted || currentSession !== speechSession) return;

      console.log("Processing chunk:", chunk);

      for await (const audioChunk of generateAudio(chunk, requestSignal)) {
        if (requestSignal.aborted || currentSession !== speechSession) return;
        yield audioChunk;
        if (requestSignal.aborted || currentSession !== speechSession) return;
      }
    }
  };

  try {
    await playback.stream(generatePCM(), requestSignal, onPlaybackRequested);
    return currentSession === speechSession && !requestSignal.aborted;
  } catch (error) {
    if (requestSignal.aborted || currentSession !== speechSession) return false;
    throw error;
  } finally {
    controller.abort();
    if (activeStreamController === controller) {
      activeStreamController = null;
    }
  }
};

export const canStreamNativePlayback = () => {
  return typeof nativePlayback?.stream === "function";
};

export const kokoroSpeech = (
  text: string,
  onPlaybackRequested?: () => void,
): Promise<boolean> => {
  return playGeneratedSpeech(text, generateWorkerAudio, onPlaybackRequested);
};

export const stopKokoroPlayback = (): void => {
  speechSession++;
  if (activeStreamController) {
    activeStreamController.abort();
    activeStreamController = null;
  }
  interruptPlayback?.();

  const playback = nativePlayback;
  if (playback) {
    playback.stop().catch((error: unknown) => {
      console.error("Failed to stop native playback:", error);
    });
  }
};

export const shutdownKokoroWorker = async (): Promise<void> => {
  if (workerExited) return;

  workerAvailable = false;

  for (const request of pendingRequests.values()) {
    request.reject(new Error("Kokoro worker is shutting down"));
  }

  pendingRequests.clear();

  await new Promise<void>((resolve, reject) => {
    const shutdownTimeout = setTimeout(() => {
      console.warn("Kokoro worker shutdown timed out; forcing termination.");

      kokoroWorker.removeListener("error", onShutdownError);
      kokoroWorker.removeListener("exit", onShutdownExit);

      kokoroWorker.terminate().then(() => {
        resolve();
      }, reject);
    }, 10000);

    const onShutdownError = (error: Error): void => {
      clearTimeout(shutdownTimeout);
      kokoroWorker.removeListener("exit", onShutdownExit);
      reject(error);
    };

    const onShutdownExit = (): void => {
      clearTimeout(shutdownTimeout);
      kokoroWorker.removeListener("error", onShutdownError);
      resolve();
    };

    kokoroWorker.once("error", onShutdownError);
    kokoroWorker.once("exit", onShutdownExit);

    try {
      kokoroWorker.postMessage({ type: "shutdown" });
    } catch (error) {
      clearTimeout(shutdownTimeout);
      kokoroWorker.removeListener("error", onShutdownError);
      kokoroWorker.removeListener("exit", onShutdownExit);
      reject(error);
    }
  });
};
