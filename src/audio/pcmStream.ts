export const chunkPCMStream = async function* (
  data: AsyncIterable<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<Buffer> {
  if (signal?.aborted) return;

  let pending: Buffer = Buffer.alloc(0);

  for await (const d of data) {
    if (signal?.aborted) return;

    pending = Buffer.concat([pending, Buffer.from(d)]);

    while (pending.length >= 4096) {
      if (signal?.aborted) return;

      yield pending.subarray(0, 4096);

      if (signal?.aborted) return;

      pending = pending.subarray(4096);
    }
  }

  if (signal?.aborted) return;

  if (pending.length % 2 !== 0)
    throw new Error("PCM stream ended with an incomplete 16-bit sample.");
  else if (pending.length) yield pending;
};
