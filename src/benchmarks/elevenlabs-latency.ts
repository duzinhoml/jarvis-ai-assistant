import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { performance } from "node:perf_hooks";
import { writeFile } from "node:fs/promises";
import { createWavBuffer } from "../audio/index.js";

if (process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID) {
  const client = new ElevenLabsClient({
    apiKey: process.env.ELEVENLABS_API_KEY,
  });

  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!voiceId || !voiceId.trim().length)
    throw new Error("ElevenLabs voice ID is not configured.");

  const modelId = "eleven_v4";

  const sampleText =
    "Allow me to introduce myself. I am Jarvis, a virtual artificial intelligence. Importing all preferences from home interface. Systems are now fully operational.";

  const main = async (): Promise<void> => {
    const requestStartedAt = performance.now();

    const audioStream = await client.textToSpeech.stream(
      voiceId,
      {
        text: sampleText,
        modelId,
        outputFormat: "pcm_24000",
      },
      {
        timeoutInSeconds: 30,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(30000),
      },
    );

    let firstAudioMs: number | undefined = undefined;
    let totalBytes = 0;
    const audioChunks: Buffer[] = [];

    for await (const chunk of audioStream) {
      if (chunk.length) {
        if (firstAudioMs === undefined) {
          firstAudioMs = performance.now() - requestStartedAt;
        }

        audioChunks.push(Buffer.from(chunk));
        totalBytes += chunk.byteLength;
      }
    }

    if (firstAudioMs === undefined)
      throw new Error("ElevenLabs returned no audio.");

    const downloadCompletedMs = performance.now() - requestStartedAt;
    console.log("[elevenlabs-benchmark]", {
      model: modelId,
      outputFormat: "pcm_24000",
      firstAudioMs: Math.round(firstAudioMs),
      downloadCompletedMs: Math.round(downloadCompletedMs),
      totalBytes,
    });

    const combinedChunks = Buffer.concat(audioChunks);
    const wavBuffer = createWavBuffer(combinedChunks, 24000);
    await writeFile("/tmp/jarvis-elevenlabs-benchmark.wav", wavBuffer);
  };

  main().catch(() => {
    console.error(
      "ElevenLabs benchmark failed. Check API access, voice configuration, and network connectivity.",
    );
    process.exitCode = 1;
  });
}
