import { type ResponseStreamEvent } from "openai/resources/responses/responses";

export type StreamingResponseState = {
  text: string;
  completed: boolean;
};

export const readResponseDeltas = async function* (
  events: AsyncIterable<ResponseStreamEvent>,
  state: StreamingResponseState,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  if (signal?.aborted) return;

  for await (const event of events) {
    if (signal?.aborted) return;

    if (event.type === "response.output_text.delta") {
      state.text += event.delta;
      yield event.delta;

      if (signal?.aborted) return;
    }

    if (event.type === "response.completed") {
      if (event.response.status !== "completed")
        throw new Error("OpenAI stream did not complete successfully.");

      state.completed = true;
      return;
    }

    if (
      event.type === "response.failed" ||
      event.type === "response.incomplete" ||
      event.type === "error"
    ) {
      throw new Error("OpenAI stream did not complete successfully.");
    }
  }

  if (signal?.aborted) return;
  throw new Error("OpenAI stream ended without confirmed completion.");
};
