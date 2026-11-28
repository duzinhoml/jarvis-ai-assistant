export const createSpeechReplay = (source: AsyncIterable<string>) => {
  const iterator = source[Symbol.asyncIterator]();
  const buffered: string[] = [];
  let replayAllowed: boolean = true;
  let closed: boolean = false;

  const primary = async function* (): AsyncGenerator<string> {
    while (true) {
      if (closed) return;
      const value = await iterator.next();
      if (closed) return;

      if (value.done) return;

      if (replayAllowed) buffered.push(value.value);
      yield value.value;
    }
  };

  const commit = () => {
    replayAllowed = false;
    buffered.length = 0;
  };

  const replay = async function* (): AsyncGenerator<string> {
    if (!replayAllowed)
      throw new Error("Speech replay is unavailable after playback starts.");

    const saved = buffered.splice(0);
    for (const string of saved) {
      if (closed) return;

      yield string;
    }

    while (true) {
      if (closed) return;
      const remainingValue = await iterator.next();
      if (closed) return;

      if (remainingValue.done) return;

      yield remainingValue.value;
    }
  };

  const close = async (): Promise<void> => {
    if (closed) return;

    closed = true;
    commit();
    await iterator.return?.();
  };

  return { primary, replay, commit, close };
};
