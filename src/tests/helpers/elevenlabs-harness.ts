import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { createWavBuffer } from "../../audio/wav.js";

type Options = {
  environment?: Record<string, string | undefined>;
  chunks?: Uint8Array[];
  stream?: (signal: AbortSignal) => Promise<AsyncIterable<Uint8Array>>;
  writeError?: Error;
  cleanupError?: Error;
};

export function elevenLabsHarness(options: Options = {}) {
  const files = new Map<string, Buffer>();
  const writes: string[] = [];
  const deleted: string[] = [];
  const errors: unknown[][] = [];
  const playbackRequests: { text: string; output: string }[] = [];
  const requests: {
    voice: string;
    body: { text: string; modelId: string; outputFormat: string };
    options: { timeoutInSeconds: number; maxRetries: number; abortSignal: AbortSignal };
  }[] = [];
  const timeouts: { milliseconds: number; controller: AbortController }[] = [];
  let clientsCreated = 0;
  let identifiers = 0;
  let streamClosed = false;

  class FakeClient {
    constructor() { clientsCreated++; }
    textToSpeech = {
      stream: async (
        voice: string,
        body: { text: string; modelId: string; outputFormat: string },
        requestOptions: { timeoutInSeconds: number; maxRetries: number; abortSignal: AbortSignal },
      ) => {
        requests.push({ voice, body, options: requestOptions });
        if (options.stream) return options.stream(requestOptions.abortSignal);
        return (async function* () {
          try {
            for (const chunk of options.chunks ?? [new Uint8Array([1, 0, 2, 0])]) yield chunk;
          } finally { streamClosed = true; }
        })();
      },
    };
  }
  const playback = {
    playGeneratedSpeech: async (
      text: string,
      generate: (text: string) => Promise<string>,
      observer?: () => void,
    ) => {
      const output = await generate(text);
      playbackRequests.push({ text, output });
      observer?.();
      return true;
    },
  };
  const imports: Record<string, unknown> = {
    "@elevenlabs/elevenlabs-js": { ElevenLabsClient: FakeClient },
    "node:fs/promises": {
      writeFile: async (path: string, buffer: Buffer) => {
        writes.push(path);
        files.set(path, options.writeError ? Buffer.from(buffer.subarray(0, 8)) : Buffer.from(buffer));
        if (options.writeError) throw options.writeError;
      },
      unlink: async (path: string) => {
        deleted.push(path);
        if (options.cleanupError) throw options.cleanupError;
        files.delete(path);
      },
    },
    "node:crypto": { randomUUID: () => `synthetic-${++identifiers}` },
    "node:os": { tmpdir: () => "/synthetic/tmp" },
    "node:path": { join: (...parts: string[]) => parts.join("/") },
    "../audio/wav.js": { createWavBuffer },
    "../audio/index.js": { createWavBuffer },
    "./kokoro.js": playback,
    "./index.js": playback,
  };
  const moduleObject = { exports: {} };
  const source = readFileSync(new URL("../../tts/elevenLabsAudio.ts", import.meta.url), "utf8");
  runInNewContext(transformSync(source, { loader: "ts", format: "cjs", target: "es2022" }).code, {
    module: moduleObject, exports: moduleObject.exports, Buffer, Error, DOMException,
    require: (name: string) => {
      if (!(name in imports)) throw new Error("Unexpected ElevenLabs test import");
      return imports[name];
    },
    // Synthetic placeholders only: this context cannot access the host process.
    process: { env: options.environment ?? {
      ELEVENLABS_API_KEY: "synthetic-placeholder",
      ELEVENLABS_VOICE_ID: "synthetic-voice",
    } },
    console: { log: () => {}, warn: () => {}, error: (...args: unknown[]) => errors.push(args) },
    AbortSignal: { any: (signals: AbortSignal[]) => AbortSignal.any(signals), timeout: (milliseconds: number) => {
      const controller = new AbortController();
      timeouts.push({ milliseconds, controller });
      return controller.signal;
    } },
  });
  const { generateElevenLabsAudio, elevenLabsSpeech, streamElevenLabsAudio } = moduleObject.exports as {
    generateElevenLabsAudio: typeof import("../../tts/elevenLabsAudio.js").generateElevenLabsAudio;
    elevenLabsSpeech: typeof import("../../tts/elevenLabsAudio.js").elevenLabsSpeech;
    streamElevenLabsAudio: typeof import("../../tts/elevenLabsAudio.js").streamElevenLabsAudio;
  };
  return {
    generateElevenLabsAudio, elevenLabsSpeech, streamElevenLabsAudio, playbackRequests, files, writes, deleted, errors, requests, timeouts,
    clientsCreated: () => clientsCreated,
    streamClosed: () => streamClosed,
  };
}
