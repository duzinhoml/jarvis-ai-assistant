import { test } from "node:test";
import assert from "node:assert/strict";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import {
  deferred,
  FakeConnectionError,
  localReply,
  requestHarness,
} from "./helpers/request-harness.js";

type Message = { role: "user" | "assistant" | "system"; content: string };
function event(value: unknown): ResponseStreamEvent {
  return value as ResponseStreamEvent;
}
const completed = () =>
  event({ type: "response.completed", response: { status: "completed" } });
const delta = (text: string) =>
  event({ type: "response.output_text.delta", delta: text });

test("conversation starts speech before model completion and saves the complete answer once", async () => {
  const finish = deferred<void>();
  const started = deferred<void>();
  const history: Message[] = [];
  const harness = requestHarness({
    stream: async function* () {
      yield delta("First sentence. ");
      await finish.promise;
      yield delta("Second sentence.");
      yield completed();
    },
  });
  let transitions = 0;
  const pending = harness.processMessage(
    "Explain",
    history,
    () => {
      transitions++;
      return true;
    },
    () => true,
    [],
    undefined,
    () => started.resolve(),
  );
  await started.promise;
  assert.deepEqual(harness.spoken, ["First sentence."]);
  assert.deepEqual(history, []);
  finish.resolve();
  const result = await pending;
  assert.equal(result?.aiResponse, "First sentence. Second sentence.");
  assert.deepEqual(harness.spoken, ["First sentence.", "Second sentence."]);
  assert.equal(transitions, 1);
  assert.equal(harness.calls.speech, 1);
  assert.equal(
    harness.logs.filter(
      (args) => args[0] === "J.A.R.V.I.S.: First sentence. Second sentence.",
    ).length,
    1,
  );
  assert.deepEqual(structuredClone(history), [
    { role: "user", content: "Explain" },
    { role: "assistant", content: "First sentence. Second sentence." },
  ]);
});

test("streamed answers work when the optional speaking callback is absent", async () => {
  const harness = requestHarness();
  assert.ok(await harness.processMessage("Explain", []));
  assert.deepEqual(harness.spoken, ["GET_TIME"]);
});

test("a rejected speaking transition closes the stream without playback or history", async () => {
  let closed = false;
  const harness = requestHarness({
    stream: async function* () {
      try {
        yield delta("First. ");
        yield completed();
      } finally {
        closed = true;
      }
    },
  });
  const history: Message[] = [];
  assert.equal(
    await harness.processMessage("Explain", history, () => false),
    null,
  );
  assert.equal(closed, true);
  assert.equal(harness.calls.speech, 0);
  assert.deepEqual(history, []);
});

test("failure after partial speech never triggers Ollama or saves a partial turn", async () => {
  const harness = requestHarness({
    stream: async function* () {
      yield delta("First. ");
      yield event({ type: "response.failed" });
    },
  });
  const history: Message[] = [];
  assert.equal(await harness.processMessage("Explain", history), null);
  assert.deepEqual(harness.spoken, ["First."]);
  assert.equal(harness.calls.fallback, 0);
  assert.deepEqual(history, []);
  assert.equal(
    harness.logs.some(
      (args) =>
        typeof args[0] === "string" && args[0].startsWith("J.A.R.V.I.S.:"),
    ),
    false,
  );
});

test("unconfirmed stream completion never flushes its final fragment or saves history", async () => {
  const harness = requestHarness({
    stream: async function* () {
      yield delta("Unfinished fragment");
    },
  });
  const history: Message[] = [];
  await assert.rejects(
    harness.processMessage("Explain", history),
    /Check API access and request configuration/,
  );
  assert.deepEqual(harness.spoken, []);
  assert.deepEqual(history, []);
});

test("a connection failure while reading the stream before playback permits Ollama recovery", async () => {
  const harness = requestHarness({
    stream: async function* () {
      yield delta("Incomplete prefix");
      throw new FakeConnectionError();
    },
    fallback: async () => localReply("Recovered answer."),
  });
  const history: Message[] = [];
  const result = await harness.processMessage("Explain", history);
  assert.equal(result?.aiResponse, "Recovered answer.");
  assert.equal(harness.calls.fallback, 1);
  assert.equal(harness.calls.speech, 1);
  assert.deepEqual(harness.spoken, []);
  assert.equal(history.at(-1)?.content, "Recovered answer.");
});

test("a connection failure after playback does not restart the answer through Ollama", async () => {
  const harness = requestHarness({
    stream: async function* () {
      yield delta("Spoken sentence. ");
      throw new FakeConnectionError();
    },
  });
  const history: Message[] = [];
  assert.equal(await harness.processMessage("Explain", history), null);
  assert.equal(harness.calls.fallback, 0);
  assert.deepEqual(harness.spoken, ["Spoken sentence."]);
  assert.deepEqual(history, []);
});

test("a stale session cannot speak or save a streamed sentence", async () => {
  const harness = requestHarness();
  const history: Message[] = [];
  assert.equal(
    await harness.processMessage("Explain", history, undefined, () => false),
    null,
  );
  assert.deepEqual(harness.spoken, []);
  assert.deepEqual(history, []);
});

test("generation timing reports only the first nonempty text delta without altering the answer", async () => {
  const harness = requestHarness({
    stream: async function* () {
      yield delta("");
      yield delta("First ");
      yield delta("sentence. ");
      yield delta("Second sentence.");
      yield completed();
    },
  });
  const result = await harness.processMessage("Explain", []);
  assert.equal(result?.aiResponse, "First sentence. Second sentence.");
  const logs = harness.logs.filter(
    (args) => args[0] === "[generation-latency]",
  );
  assert.equal(logs.length, 2);
  const opening = logs[0]![1] as { stage: string; durationMs: number };
  assert.equal(opening.stage, "request_to_stream_open");
  assert.equal(Number.isInteger(opening.durationMs), true);
  assert.ok(opening.durationMs >= 0);
  const timing = logs[1]![1] as { stage: string; durationMs: number };
  assert.equal(timing.stage, "request_to_first_text_delta");
  assert.equal(Number.isInteger(timing.durationMs), true);
  assert.ok(timing.durationMs >= 0);
});

test("completed speech closes the SDK stream without aborting the caller signal", async () => {
  const harness = requestHarness();
  const controller = new AbortController();
  assert.ok(
    await harness.processMessage(
      "Explain",
      [],
      undefined,
      undefined,
      [],
      controller.signal,
    ),
  );
  assert.equal(harness.streamControllers.length, 1);
  assert.equal(harness.streamControllers[0]?.signal.aborted, true);
  assert.equal(controller.signal.aborted, false);
});

test("an early unsuccessful speech result still closes the SDK stream", async () => {
  const harness = requestHarness({
    stream: async function* () {
      yield delta("First sentence. ");
      yield delta("Remaining text.");
      yield completed();
    },
    speak: async () => false,
  });
  const history: Message[] = [];
  assert.equal(await harness.processMessage("Explain", history), null);
  assert.equal(harness.streamControllers[0]?.signal.aborted, true);
  assert.deepEqual(history, []);
});
