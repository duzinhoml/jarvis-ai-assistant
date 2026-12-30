export async function providerJson(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    ...init,
    redirect: "error",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(20000)])
      : AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Provider request failed.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing provider response.");
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const r = await reader.read();
      if (r.done) break;
      total += r.value.length;
      if (total > 65536) throw new Error("Provider response too large.");
      chunks.push(r.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    "error" in data
  )
    throw new Error("Invalid provider response.");
  return data;
}
