import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { writeFile, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWavBuffer } from "../audio/index.js";
import { playGeneratedSpeech } from "./kokoro.js";

export const generateElevenLabsAudio = async (
  text: string,
): Promise<string> => {
  let outputPath: string | undefined = undefined;

  try {
    if (!process.env.ELEVENLABS_API_KEY || !process.env.ELEVENLABS_VOICE_ID)
      throw new Error("ElevenLabs API key or voice ID is not configured.");

    const voiceId = process.env.ELEVENLABS_VOICE_ID;
    if (!voiceId || !voiceId.trim().length)
      throw new Error("ElevenLabs voice ID is not configured.");

    const client = new ElevenLabsClient({
      apiKey: process.env.ELEVENLABS_API_KEY,
    });

    const audioStream = await client.textToSpeech.stream(
      voiceId,
      {
        text: text,
        modelId: "eleven_v4",
        outputFormat: "pcm_24000",
      },
      {
        timeoutInSeconds: 30,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(30000),
      },
    );

    const audioChunks: Buffer[] = [];
    let totalBytes: number = 0;

    for await (const chunk of audioStream) {
      if (!chunk.length) continue;

      if (totalBytes + chunk.byteLength > 2880000) {
        throw new Error(
          "ElevenLabs audio exceeds the supported 60-second limit.",
        );
      }

      audioChunks.push(Buffer.from(chunk));
      totalBytes += chunk.byteLength;
    }

    if (totalBytes === 0 || totalBytes % 2 !== 0)
      throw new Error("ElevenLabs returned invalid PCM audio.");

    const pcmData = Buffer.concat(audioChunks);
    const wavBuffer = createWavBuffer(pcmData, 24000);
    outputPath = join(tmpdir(), `jarvis-elevenlabs-${randomUUID()}.wav`);
    await writeFile(outputPath, wavBuffer);

    return outputPath;
  } catch (error) {
    if (outputPath) {
      try {
        await unlink(outputPath);
      } catch (error) {
        const isMissingFile =
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "ENOENT";

        if (!isMissingFile) {
          console.error(
            "Failed to clean up an incomplete ElevenLabs WAV file.",
          );
        }
      }
    }

    throw new Error(
      "ElevenLabs speech generation failed. Check provider access, voice configuration, or audio output.",
    );
  }
};

export const elevenLabsSpeech = async (
  text: string | AsyncIterable<string>,
  onPlaybackRequested?: () => void,
): Promise<boolean> => {
  return playGeneratedSpeech(
    text,
    generateElevenLabsAudio,
    onPlaybackRequested,
  );
};

export const streamElevenLabsAudio = async function* (
  text: string,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array> {
  if (signal?.aborted) return;

  try {
    if (!process.env.ELEVENLABS_API_KEY || !process.env.ELEVENLABS_VOICE_ID)
      throw new Error("ElevenLabs API key or voice ID is not configured.");

    const voiceId = process.env.ELEVENLABS_VOICE_ID;
    if (!voiceId || !voiceId.trim().length)
      throw new Error("ElevenLabs voice ID is not configured.");

    const client = new ElevenLabsClient({
      apiKey: process.env.ELEVENLABS_API_KEY,
    });

    const timeoutSignal = AbortSignal.timeout(30000);
    const requestSignal = signal
      ? AbortSignal.any([signal, timeoutSignal])
      : timeoutSignal;

    const audio = await client.textToSpeech.stream(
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

    let totalBytes: number = 0;

    for await (const chunk of audio) {
      requestSignal.throwIfAborted();

      if (!chunk.byteLength) continue;
      if (totalBytes + chunk.byteLength > 2_880_000)
        throw new Error(
          "ElevenLabs audio stream exceeded the 60-second limit.",
        );

      totalBytes += chunk.byteLength;
      yield chunk;
      requestSignal.throwIfAborted();
    }

    requestSignal.throwIfAborted();
    if (!totalBytes || totalBytes % 2 !== 0)
      throw new Error("ElevenLabs returned empty or incomplete PCM audio.");
  } catch (error) {
    if (signal?.aborted) {
      throw new DOMException(
        "Native audio streaming was cancelled.",
        "AbortError",
      );
    }

    if (error instanceof Error && error.name === "TimeoutError") {
      throw new DOMException(
        "ElevenLabs audio streaming timed out.",
        "TimeoutError",
      );
    }

    throw new Error(
      "ElevenLabs audio streaming failed. Check provider access, voice configuration, or audio output.",
    );
  }
};
