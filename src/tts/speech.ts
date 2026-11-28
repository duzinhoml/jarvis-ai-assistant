import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { kokoroSpeech } from "./kokoro.js";
import {
  elevenLabsSpeech,
  generateElevenLabsAudio,
  streamElevenLabsAudio,
} from "./elevenLabsAudio.js";
import {
  playGeneratedSpeech,
  generateWorkerAudio,
  canStreamNativePlayback,
  playStreamedSpeech,
} from "./kokoro.js";
import { createSpeechReplay } from "./speechReplay.js";

const execFileAsync = promisify(execFile);

export const speak = async (
  text: string,
  onPlaybackRequested?: () => void,
): Promise<boolean> => {
  let playbackRequested: boolean = false;
  const reportPlaybackRequested = () => {
    playbackRequested = true;
    onPlaybackRequested?.();
  };

  try {
    return await elevenLabsSpeech(text, reportPlaybackRequested);
  } catch (error) {
    if (playbackRequested) {
      console.warn(
        "Speech failed after playback was requested. The response will not be replayed.",
      );
      return false;
    }

    console.warn(
      "ElevenLabs speech is unavailable before playback. Using local Kokoro fallback.",
    );
  }

  try {
    return await kokoroSpeech(text, reportPlaybackRequested);
  } catch (error) {
    const interrupted =
      error instanceof Error && "signal" in error && error.signal === "SIGINT";
    if (interrupted) return false;

    if (
      error instanceof Error &&
      (error.message === "Kokoro worker is shutting down" ||
        error.message === "Kokoro worker is unavailable")
    ) {
      return false;
    }

    if (playbackRequested) {
      console.warn(
        "Speech failed after playback was requested. The response will not be replayed.",
      );
      return false;
    }

    console.error("Failed to run Kokoro:", error);

    reportPlaybackRequested();
    await execFileAsync("say", [text]);

    return true;
  }
};

export const speakStream = async (
  text: AsyncIterable<string>,
  onPlaybackRequested?: () => void,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (signal?.aborted) return false;

  const input = createSpeechReplay(text);

  let playbackRequested: boolean = false;
  let usingKokoro: boolean = false;

  const reportPlaybackRequested = (): void => {
    playbackRequested = true;
    input.commit();
    onPlaybackRequested?.();
  };

  const generateAudio = async (sentence: string): Promise<string> => {
    if (usingKokoro) return await generateWorkerAudio(sentence);

    try {
      return await generateElevenLabsAudio(sentence);
    } catch (error) {
      if (playbackRequested) throw error;

      usingKokoro = true;
      console.warn(
        "ElevenLabs speech is unavailable before playback. Using local Kokoro fallback.",
      );
      return await generateWorkerAudio(sentence);
    }
  };

  let speechInput: AsyncIterable<string> = input.primary();

  try {
    if (canStreamNativePlayback()) {
      try {
        return await playStreamedSpeech(
          speechInput,
          streamElevenLabsAudio,
          reportPlaybackRequested,
          signal,
        );
      } catch (error) {
        if (signal?.aborted) return false;

        if (playbackRequested) throw error;
        else {
          usingKokoro = true;
          speechInput = input.replay();
          console.warn(
            "ElevenLabs audio streaming is unavailable before playback. Using local Kokoro fallback.",
          );
        }
      }
    }

    return await playGeneratedSpeech(
      speechInput,
      generateAudio,
      reportPlaybackRequested,
    );
  } catch (error) {
    console.error(
      "Streaming speech failed. The response will not be replayed.",
    );
    return false;
  } finally {
    void input
      .close()
      .catch(() => console.error("Failed to close streaming speech input."));
  }
};
