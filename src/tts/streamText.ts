import { chunkSpeechText } from "./chunkText.js";

export const takeSpeechSentence = (
  text: string,
  isFinal: boolean = false,
): { sentence: string | undefined; remainder: string } => {
  const punctuationSearch = text.search(/[.!?]\s+/);

  if (punctuationSearch === -1) {
    if (isFinal) {
      return {
        sentence: !text.trim().length ? undefined : text.trim(),
        remainder: "",
      };
    }

    return { sentence: undefined, remainder: text };
  }

  const trimmedSentence = text.slice(0, punctuationSearch + 1).trim();
  const remainderOfSentence = text.slice(punctuationSearch + 1).trimStart();

  return { sentence: trimmedSentence, remainder: remainderOfSentence };
};

export const streamSpeechSentences = async function* (
  deltas: AsyncIterable<string>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  if (signal?.aborted) return;

  let buffer = "";

  for await (const delta of deltas) {
    if (signal?.aborted) return;

    buffer += delta;

    while (true) {
      if (signal?.aborted) return;

      const speechSentence = takeSpeechSentence(buffer);
      if (speechSentence.sentence === undefined) break;

      buffer = speechSentence.remainder;
      yield speechSentence.sentence;
    }
  }

  if (signal?.aborted) return;

  const finalSentence = takeSpeechSentence(buffer, true);
  if (finalSentence.sentence !== undefined) yield finalSentence.sentence;
};

export const iterateSpeechChunks = async function* (
  input: string | AsyncIterable<string>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  if (signal?.aborted) return;

  if (typeof input === "string") {
    for (const chunk of chunkSpeechText(input)) {
      if (signal?.aborted) return;

      yield chunk;

      if (signal?.aborted) return;
    }

    return;
  }

  for await (const sentence of input) {
    if (signal?.aborted) return;

    for (const chunk of chunkSpeechText(sentence)) {
      if (signal?.aborted) return;

      yield chunk;

      if (signal?.aborted) return;
    }

    if (signal?.aborted) return;
  }
};
