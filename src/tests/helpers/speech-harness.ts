import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { promisify } from "node:util";
import { transformSync } from "esbuild";
import { createSpeechReplay } from "../../tts/speechReplay.js";

type SpeechProvider = (notify?: () => void) => Promise<boolean>;
export function speechHarness(options: {
  kokoro?: SpeechProvider;
  elevenLabs?: SpeechProvider;
  generatePrimary?: (text: string) => Promise<string>;
  generateLocal?: (text: string) => Promise<string>;
  streamResult?: boolean;
  nativePCM?: boolean;
  pcmResult?: boolean;
  streamAudio?: (text: string, signal: AbortSignal) => AsyncIterable<Uint8Array>;
} = {}) {
  const calls = { kokoro: 0, elevenLabs: 0, say: 0 };
  const chunks = { primary: [] as string[], local: [] as string[], played: [] as string[] };
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  const pcm = { requested: [] as string[], received: [] as number[], calls: 0, signals: [] as AbortSignal[] };
  const imports: Record<string, unknown> = {
    "./speechReplay.js": { createSpeechReplay },
    "node:util": { promisify },
    "node:child_process": {
      execFile: (command: string, _args: string[], callback: (error: Error | null) => void) => {
        if (command !== "say") throw new Error("Unexpected speech test process");
        calls.say++;
        callback(null);
      },
    },
    "./kokoro.js": {
      canStreamNativePlayback: () => options.nativePCM ?? false,
      playStreamedSpeech: async (
        input: AsyncIterable<string>,
        generate: (text: string, signal: AbortSignal) => AsyncIterable<Uint8Array>,
        notify?: () => void,
        signal: AbortSignal = new AbortController().signal,
      ) => {
        pcm.calls++;
        let reported = false;
        for await (const text of input) {
          for await (const bytes of generate(text, signal)) {
            if (!reported) { reported = true; notify?.(); }
            pcm.received.push(...bytes);
          }
        }
        return options.pcmResult ?? true;
      },
      generateWorkerAudio: async (text: string) => {
        chunks.local.push(text);
        return options.generateLocal ? options.generateLocal(text) : "local.wav";
      },
      playGeneratedSpeech: async (input: AsyncIterable<string>, generate: (text: string) => Promise<string>, notify?: () => void) => {
        for await (const text of input) {
          const output = await generate(text);
          notify?.();
          chunks.played.push(output);
        }
        return options.streamResult ?? true;
      },
      kokoroSpeech: async (_text: string, notify?: () => void) => {
        calls.kokoro++;
        if (options.kokoro) return options.kokoro(notify);
        notify?.();
        return true;
      },
    },
    "./elevenLabsAudio.js": {
      streamElevenLabsAudio: async function* (text: string, signal: AbortSignal) {
        pcm.requested.push(text);
        pcm.signals.push(signal);
        if (options.streamAudio) yield* options.streamAudio(text, signal);
        else yield Uint8Array.of(1, 0);
      },
      generateElevenLabsAudio: async (text: string) => {
        chunks.primary.push(text);
        return options.generatePrimary ? options.generatePrimary(text) : "primary.wav";
      },
      elevenLabsSpeech: async (_text: string, notify?: () => void) => {
        calls.elevenLabs++;
        if (options.elevenLabs) return options.elevenLabs(notify);
        throw new Error("Synthetic primary speech failure");
      },
    },
  };
  const moduleObject = { exports: {} };
  const source = readFileSync(new URL("../../tts/speech.ts", import.meta.url), "utf8");
  runInNewContext(transformSync(source, { loader: "ts", format: "cjs", target: "es2022" }).code, {
    module: moduleObject, exports: moduleObject.exports, Error,
    require: (name: string) => {
      if (!(name in imports)) throw new Error("Unexpected speech test import");
      return imports[name];
    },
    console: {
      log: () => {},
      warn: (...args: unknown[]) => warnings.push(args),
      error: (...args: unknown[]) => errors.push(args),
    },
  });
  const { speak, speakStream } = moduleObject.exports as Pick<typeof import("../../tts/speech.js"), "speak" | "speakStream">;
  return { speak, speakStream, calls, chunks, pcm, warnings, errors };
}
