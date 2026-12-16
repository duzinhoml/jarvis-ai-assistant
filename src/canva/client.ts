import { Client, StreamableHTTPClientTransport, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { CANVA_MCP_URL } from "./config.js";

// Construction is inert: authorization/network access starts only on explicit Connect.
export const createCanvaClient = (authProvider: OAuthClientProvider) => {
  const abortController = new AbortController();
  return {
  client: new Client({ name: "jarvis-canva", version: "1.0.0" }),
  transport: new StreamableHTTPClientTransport(new URL(CANVA_MCP_URL), {
    authProvider,
    fetch: (input, init) => fetch(input, {
      ...init,
      signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(30_000), ...(init?.signal ? [init.signal] : [])]),
    }),
  }),
  abort: () => abortController.abort(),
  };
};
