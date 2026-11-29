import { type TimedLcdFrame, buildTimedLcdFrames } from "./speechTiming.js";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { createWavBuffer } from "../../audio/wav.js";
import { writeFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TimedSpeechAudio = {
  path: string;
  frames: TimedLcdFrame[];
};

export const generateTimedSpeechAudio = async (
  text: string,
  signal?: AbortSignal,
): Promise<TimedSpeechAudio> => {
  signal?.throwIfAborted();

  if (!process.env.ELEVENLABS_API_KEY || !process.env.ELEVENLABS_VOICE_ID)
    throw new Error("ElevenLabs API key or voice ID is not configured.");

  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey || !apiKey.trim().length)
    throw new Error("ElevenLabs API key is not configured.");

  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!voiceId || !voiceId.trim().length)
    throw new Error("ElevenLabs voice ID is not configured.");

  const client = new ElevenLabsClient({
    apiKey,
  });

  const timeoutSignal = AbortSignal.timeout(30_000);
  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  const response = await client.textToSpeech.convertWithTimestamps(
    voiceId,
    {
      text,
      modelId: "eleven_v4",
      outputFormat: "pcm_24000",
    },
    {
      timeoutInSeconds: 30,
      maxRetries: 0,
      abortSignal: requestSignal,
    },
  );

  requestSignal.throwIfAborted();

  const alignment = response.normalizedAlignment ?? response.alignment;
  if (!alignment) {
    throw new Error(
      "Cannot synchronize LCD: ElevenLabs returned audio without character timestamps.",
    );
  }

  const frames = buildTimedLcdFrames(
    alignment.characters,
    alignment.characterStartTimesSeconds,
  );
  const pcmData: Buffer = Buffer.from(response.audioBase64, "base64");
  if (
    !pcmData.byteLength ||
    pcmData.byteLength % 2 !== 0 ||
    pcmData.byteLength > 2_880_000
  ) {
    throw new Error(
      "Cannot generate timed speech: returned PCM audio is empty, incomplete, or exceeds 60 seconds.",
    );
  }

  const outputPath = join(tmpdir(), `jarvis-timed-${randomUUID()}.wav`);
  try {
    await writeFile(outputPath, createWavBuffer(pcmData, 24_000));
    requestSignal.throwIfAborted();
    return { path: outputPath, frames };
  } catch (error) {
    try {
      await unlink(outputPath);
    } catch (cleanupError) {
      const isMissingFile =
        typeof cleanupError === "object" &&
        cleanupError !== null &&
        "code" in cleanupError &&
        cleanupError.code === "ENOENT";

      if (!isMissingFile) {
        console.error(
          "Failed to remove incomplete timed speech WAV:",
          cleanupError,
        );
      }
    }
    throw error;
  }
};
