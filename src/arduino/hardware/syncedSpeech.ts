import { playGeneratedSpeech } from "../../tts/kokoro.js";
import { generateTimedSpeechAudio } from "./timedSpeech.js";
import { startTimedLcdDisplay } from "./speechDisplay.js";
import { type TimedLcdFrame } from "./speechTiming.js";
import { speak } from "../../tts/speech.js";
import { displayLcdResponse } from "./arduino.js";
import { createSpeechReplay } from "../../tts/speechReplay.js";

export const speakSynced = async (
  text: string | AsyncIterable<string>,
  onPlaybackRequested?: () => void,
  signal?: AbortSignal,
): Promise<boolean> => {
  if (signal?.aborted) return false;

  const replay =
    typeof text === "string" ? undefined : createSpeechReplay(text);

  const pendingFrames: TimedLcdFrame[][] = [];
  let stopDisplay: (() => void) | undefined;
  let playbackStarted: boolean = false;

  const generateAudio = async (chunk: string): Promise<string> => {
    const audio = await generateTimedSpeechAudio(chunk, signal);
    pendingFrames.push(audio.frames);
    return audio.path;
  };

  const handlePlaybackRequested = (): void => {
    stopDisplay?.();
    if (signal?.aborted) return;

    const frames = pendingFrames.shift();
    if (!frames) {
      throw new Error(
        "Cannot synchronize LCD: no timing frames are queued for this audio chunk.",
      );
    }

    playbackStarted = true;
    replay?.commit();
    stopDisplay = startTimedLcdDisplay(frames, signal);
    onPlaybackRequested?.();
  };

  try {
    return await playGeneratedSpeech(
      replay ? replay.primary() : text,
      generateAudio,
      handlePlaybackRequested,
    );
  } catch (error) {
    if (signal?.aborted) return false;

    if (playbackStarted) {
      console.error(
        "Synchronized speech failed after playback started; the response will not be replayed.",
        error,
      );
      return false;
    }

    stopDisplay?.();
    let fallbackText = typeof text === "string" ? text : "";
    if (replay) {
      for await (const sentence of replay.replay()) {
        if (signal?.aborted) return false;

        fallbackText = `${fallbackText} ${sentence}`;
      }
    }

    if (signal?.aborted || !fallbackText.trim().length) return false;

    console.error(
      "Timed speech is unavailable before playback; using ordinary speech and LCD scrolling.",
      error,
    );
    const result = await Promise.all([
      speak(fallbackText, onPlaybackRequested),
      displayLcdResponse(fallbackText, signal),
    ]);
    return result[0];
  } finally {
    stopDisplay?.();
    try {
      await replay?.close();
    } catch (error) {
      console.error("Failed to close synchronized speech input:", error);
    }
  }
};
