import { test } from "node:test";
import assert from "node:assert/strict";
import type { ResponseStreamEvent } from "openai/resources/responses/responses";
import {
  readResponseDeltas,
  type StreamingResponseState,
} from "../conversation/streamResponse.js";
import { streamSpeechSentences } from "../tts/streamText.js";

const event = (value: unknown) => value as ResponseStreamEvent;
const delta = (text: string) =>
  event({ type: "response.output_text.delta", delta: text });
const completed = () =>
  event({ type: "response.completed", response: { status: "completed" } });
const fresh = (): StreamingResponseState => ({ text: "", completed: false });
async function* events(values: ResponseStreamEvent[]) {
  yield* values;
}
async function collect(source: AsyncIterable<string>) {
  const values: string[] = [];
  for await (const value of source) values.push(value);
  return values;
}

test("OpenAI delta reader preserves text exactly and requires confirmed completion", async () => {
  const state = fresh();
  const result = await collect(
    readResponseDeltas(
      events([
        delta("A clo"),
        delta("sure. "),
        delta("Final sentence"),
        completed(),
      ]),
      state,
    ),
  );
  assert.deepEqual(result, ["A clo", "sure. ", "Final sentence"]);
  assert.equal(state.text, "A closure. Final sentence");
  assert.equal(state.completed, true);
});

test("confirmed completion closes the upstream iterator without reading extra events", async () => {
  let closed = false;
  async function* source() {
    try {
      yield completed();
      throw new Error("Must not read beyond completion");
    } finally {
      closed = true;
    }
  }
  const state = fresh();
  assert.deepEqual(await collect(readResponseDeltas(source(), state)), []);
  assert.equal(state.completed, true);
  assert.equal(closed, true);
});

test("OpenAI delta reader ignores non-output events without speaking their contents", async () => {
  const state = fresh();
  const result = await collect(
    readResponseDeltas(
      events([
        event({ type: "response.created" }),
        event({
          type: "response.reasoning_text.delta",
          delta: "Synthetic hidden reasoning",
        }),
        delta("Visible answer"),
        completed(),
      ]),
      state,
    ),
  );
  assert.deepEqual(result, ["Visible answer"]);
  assert.equal(state.text, "Visible answer");
});

test("failed, incomplete, and explicit error events expose only a fixed failure", async () => {
  for (const type of ["response.failed", "response.incomplete", "error"]) {
    const state = fresh();
    await assert.rejects(
      collect(
        readResponseDeltas(
          events([
            delta("Partial"),
            event({ type, message: "Synthetic private provider detail" }),
          ]),
          state,
        ),
      ),
      { message: "OpenAI stream did not complete successfully." },
    );
    assert.equal(state.completed, false);
  }
});

test("a completion event with a non-completed response status is rejected", async () => {
  const state = fresh();
  await assert.rejects(
    collect(
      readResponseDeltas(
        events([
          event({
            type: "response.completed",
            response: { status: "incomplete" },
          }),
        ]),
        state,
      ),
    ),
    { message: "OpenAI stream did not complete successfully." },
  );
  assert.equal(state.completed, false);
});

test("an unconfirmed end never flushes an incomplete sentence into speech", async () => {
  const state = fresh();
  const sentences = streamSpeechSentences(
    readResponseDeltas(
      events([delta("Complete sentence. Unfinished tail")]),
      state,
    ),
  );
  assert.equal((await sentences.next()).value, "Complete sentence.");
  await assert.rejects(sentences.next(), {
    message: "OpenAI stream ended without confirmed completion.",
  });
  assert.equal(state.completed, false);
});

test("confirmed completion permits the final sentence to be emitted", async () => {
  const state = fresh();
  const sentences = await collect(
    streamSpeechSentences(
      readResponseDeltas(
        events([
          delta("First sentence. Final without punctuation"),
          completed(),
        ]),
        state,
      ),
    ),
  );
  assert.deepEqual(sentences, ["First sentence.", "Final without punctuation"]);
  assert.equal(state.completed, true);
});

test("pre-aborted readers do not consume events or mark completion", async () => {
  const controller = new AbortController();
  controller.abort();
  let reads = 0;
  async function* source() {
    reads++;
    yield completed();
  }
  const state = fresh();
  assert.deepEqual(
    await collect(readResponseDeltas(source(), state, controller.signal)),
    [],
  );
  assert.equal(reads, 0);
  assert.deepEqual(state, fresh());
});

test("cancellation while paused at a delta avoids another upstream read", async () => {
  const controller = new AbortController();
  let closed = false;
  async function* source() {
    try {
      yield delta("Partial");
      throw new Error("Must not fetch another event after cancellation");
    } finally {
      closed = true;
    }
  }
  const state = fresh();
  const reader = readResponseDeltas(source(), state, controller.signal);
  assert.equal((await reader.next()).value, "Partial");
  controller.abort();
  assert.equal((await reader.next()).done, true);
  assert.equal(closed, true);
  assert.equal(state.completed, false);
});

test("cancellation at input end suppresses the incomplete-end error and final speech", async () => {
  const controller = new AbortController();
  async function* source() {
    yield delta("Unfinished tail");
    controller.abort();
  }
  const state = fresh();
  assert.deepEqual(
    await collect(
      streamSpeechSentences(
        readResponseDeltas(source(), state, controller.signal),
        controller.signal,
      ),
    ),
    [],
  );
  assert.equal(state.completed, false);
});

test("an upstream transport error propagates without completing or flushing the response", async () => {
  async function* source() {
    yield delta("Unfinished tail");
    throw new Error("Synthetic transport failure");
  }
  const state = fresh();
  await assert.rejects(
    collect(streamSpeechSentences(readResponseDeltas(source(), state))),
    /Synthetic transport failure/,
  );
  assert.equal(state.completed, false);
});
