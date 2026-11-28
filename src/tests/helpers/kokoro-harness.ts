import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { deferred } from "./request-harness.js";

export async function settleAudioTasks() {
  for (let index = 0; index < 40; index++) await Promise.resolve();
}

export function kokoroHarness(chunks: string[], backend: "native" | "afplay" = "native") {
  const generations: { requestId: number; text: string }[] = [];
  const playbacks: { path: string; finish: () => void; fail: () => void }[] = [];
  const deleted: string[] = [];
  const events: string[] = [];
  const errors: unknown[][] = [];

  class FakeWorker extends EventEmitter {
    postMessage(message: { type: string; requestId: number; text: string }) {
      if (message.type !== "generate") throw new Error("Unexpected worker operation");
      generations.push({ requestId: message.requestId, text: message.text });
      events.push(`generate:${message.text}`);
    }
  }
  const worker = new FakeWorker();
  class FakeChild extends EventEmitter {
    kill() { this.emit("close", null, "SIGTERM"); return true; }
  }
  const imports: Record<string, unknown> = {
    "node:child_process": {
      execFile: (command: string, args: string[]) => {
        if (command !== "afplay") throw new Error("Unexpected child process");
        const child = new FakeChild();
        const path = args[0]!;
        events.push(`play:${path}`);
        playbacks.push({ path, finish: () => { child.emit("close", 0, null); }, fail: () => {
          child.emit("error", new Error("Synthetic playback failure"));
        } });
        return child;
      },
    },
    "node:fs/promises": { unlink: async (path: string) => { deleted.push(path); } },
    "./streamText.js": {
      iterateSpeechChunks: async function* (input: string | AsyncIterable<string>) {
        if (typeof input === "string") yield* chunks;
        else yield* input;
      },
    },
    "node:worker_threads": { Worker: class { constructor() { return worker; } } },
    "node:path": { resolve: (path: string) => `/synthetic/${path}` },
  };
  const moduleObject = { exports: {} };
  const source = readFileSync(new URL("../../tts/kokoro.ts", import.meta.url), "utf8");
  const compiled = transformSync(source, {
    loader: "ts", format: "cjs", target: "es2022",
    define: { "import.meta.url": JSON.stringify("file:///synthetic/tts/kokoro.ts") },
  }).code;
  runInNewContext(compiled, {
    module: moduleObject, exports: moduleObject.exports, URL, AbortController, AbortSignal,
    require: (name: string) => {
      if (!(name in imports)) throw new Error("Unexpected Kokoro test import");
      return imports[name];
    },
    console: { log: () => {}, warn: () => {}, error: (...args: unknown[]) => errors.push(args) },
    setTimeout: () => { throw new Error("Unexpected worker shutdown timer"); },
    clearTimeout: () => {},
  });
  const api = moduleObject.exports as Pick<
    typeof import("../../tts/kokoro.js"),
    "kokoroSpeech" | "playGeneratedSpeech" | "playStreamedSpeech" | "stopKokoroPlayback" | "configureNativePlayback"
  >;
  if (backend === "native") {
    api.configureNativePlayback({
      play: (path: string) => {
        const done = deferred<void>();
        let reject!: (error: Error) => void;
        const failed = new Promise<never>((_, fail) => { reject = fail; });
        events.push(`play:${path}`);
        playbacks.push({ path, finish: () => done.resolve(), fail: () => reject(new Error("Synthetic playback failure")) });
        return Promise.race([done.promise, failed]);
      },
      stop: async () => { for (const playback of playbacks) playback.finish(); },
    });
  }

  function generated(index: number, output: string) {
    const request = generations[index];
    if (!request) throw new Error("Missing synthetic generation request");
    worker.emit("message", { type: "generated", requestId: request.requestId, output });
  }
  function generationFailed(index: number) {
    const request = generations[index];
    if (!request) throw new Error("Missing synthetic generation request");
    worker.emit("message", { type: "error", requestId: request.requestId, message: "Synthetic synthesis failure" });
  }

  return { ...api, generations, playbacks, deleted, events, errors, generated, generationFailed };
}
