import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { performance } from "node:perf_hooks";
import { isValidLocalCommand } from "../../commands/router.js";
import { matchDirectCommand } from "../../commands/direct.js";
import { canRouteConversation } from "../../commands/conversational.js";
import { buildMemoryContext, buildLearningPreferenceContext, retrieveMemoryContext, isMemoryCommand } from "../../memory/index.js";
import { readResponseDeltas } from "../../conversation/streamResponse.js";
import { streamSpeechSentences } from "../../tts/streamText.js";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";

type RequestOptions = { signal?: AbortSignal | undefined };
type ModelReply = { status: string; output_text: string };
type LocalReply = { ok: boolean; status: number; json: () => Promise<unknown> };

export class FakeAPIError extends Error {
  constructor(public status?: number) {
    super("Simulated provider failure");
  }
}
export class FakeConnectionError extends FakeAPIError {}
export class FakeTimeoutError extends FakeConnectionError {}

export function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export function waitForAbort(signal?: AbortSignal | null): Promise<never> {
  if (!signal) throw new Error("Expected a request signal");
  return new Promise((_, reject) => {
    const abort = () =>
      reject(new DOMException("Simulated cancellation", "AbortError"));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

export function localReply(
  content = "A simulated answer.",
  classification = "GET_TIME",
): LocalReply {
  return {
    ok: true,
    status: 200,
    json: async () => ({ response: classification, message: { content } }),
  };
}

type HarnessOptions = {
  memoryDebug?: string;
  primary?: (options: RequestOptions) => Promise<ModelReply>;
  stream?: (options: RequestOptions) => AsyncIterable<ResponseStreamEvent>;
  fallback?: (options: RequestInit) => Promise<LocalReply>;
  speak?: (onPlaybackRequested?: () => void) => Promise<boolean>;
};

export function requestHarness(options: HarnessOptions = {}) {
  const calls = { primary: 0, fallback: 0, speech: 0 };
  const logs: unknown[][] = [];
  const modelRequests: { stream?: boolean; input?: unknown }[] = [];
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  const spoken: string[] = [];
  const timeouts: { milliseconds: number; controller: AbortController }[] = [];
  const streamControllers: AbortController[] = [];
  function wrapStream(events: AsyncIterable<unknown>) {
    const controller = new AbortController();
    streamControllers.push(controller);
    return { controller, [Symbol.asyncIterator]: () => events[Symbol.asyncIterator]() };
  }

  class FakeOpenAI {
    static APIError = FakeAPIError;
    static APIConnectionError = FakeConnectionError;
    responses = {
      create: async (body: { stream?: boolean; input?: unknown }, requestOptions: RequestOptions) => {
        calls.primary++;
        modelRequests.push(structuredClone(body));
        if (body.stream && options.stream) return wrapStream(options.stream(requestOptions));
        const reply = await (options.primary
          ? options.primary(requestOptions)
          : { status: "completed", output_text: "GET_TIME" });
        if (!body.stream) return reply;
        return wrapStream((async function* () {
          yield { type: "response.output_text.delta", delta: reply.output_text };
          yield { type: "response.completed", response: { status: reply.status } };
        })());
      },
    };
  }

  const imports: Record<string, unknown> = {
    "node:perf_hooks": { performance },
    openai: FakeOpenAI,
    "./router.js": { isValidLocalCommand },
    "./direct.js": { matchDirectCommand },
    "./conversational.js": { canRouteConversation },
    "../memory/index.js": { buildMemoryContext, buildLearningPreferenceContext, retrieveMemoryContext, isMemoryCommand },
    "./index.js": { MAX_CONTEXT_TURNS: 10, MAX_CONTEXT_CHARACTERS: 6000 },
    "./streamResponse.js": { readResponseDeltas },
    "../tts/index.js": {
      streamSpeechSentences,
      speakStream: async (input: AsyncIterable<string>, notify?: () => void) => {
        let started = false;
        try {
          for await (const sentence of input) {
            if (!started) { calls.speech++; started = true; }
            spoken.push(sentence);
            if (options.speak) {
              if (!(await options.speak(notify))) return false;
            } else notify?.();
          }
          return true;
        } catch { return false; }
      },
      speak: async (_text: string, onPlaybackRequested?: () => void) => {
        calls.speech++;
        if (options.speak) return options.speak(onPlaybackRequested);
        onPlaybackRequested?.();
        return true;
      },
    },
  };

  function load(file: URL) {
    const moduleObject = { exports: {} };
    const compiled = transformSync(readFileSync(file, "utf8"), {
      loader: "ts",
      format: "cjs",
      target: "es2022",
    }).code;
    runInNewContext(compiled, {
      module: moduleObject,
      exports: moduleObject.exports,
      require: (name: string) => {
        if (!(name in imports)) throw new Error("Unexpected test import");
        return imports[name];
      },
      process: { env: { JARVIS_MEMORY_DEBUG: options.memoryDebug } },
      console: {
        log: (...args: unknown[]) => logs.push(args),
        warn: (...args: unknown[]) => warnings.push(args),
        error: (...args: unknown[]) => errors.push(args),
      },
      AbortSignal: {
        any: (signals: AbortSignal[]) => AbortSignal.any(signals),
        timeout: (milliseconds: number) => {
          const controller = new AbortController();
          timeouts.push({ milliseconds, controller });
          return controller.signal;
        },
      },
      fetch: async (_url: unknown, requestOptions: RequestInit) => {
        calls.fallback++;
        if (!options.fallback) throw new Error("Unexpected fallback request");
        return options.fallback(requestOptions);
      },
    });
    return moduleObject.exports;
  }

  const { classifyIntent } = load(
    new URL("../../commands/classifier.ts", import.meta.url),
  ) as {
    classifyIntent: typeof import("../../commands/classifier.js").classifyIntent;
  };
  const { processMessage } = load(
    new URL("../../conversation/ai.ts", import.meta.url),
  ) as {
    processMessage: typeof import("../../conversation/ai.js").processMessage;
  };

  return {
    classifyIntent,
    processMessage,
    calls,
    logs,
    modelRequests,
    warnings,
    errors,
    spoken,
    timeouts,
    streamControllers,
  };
}
