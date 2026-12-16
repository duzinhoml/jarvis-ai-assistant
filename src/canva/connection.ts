import { UnauthorizedError, type Tool } from "@modelcontextprotocol/client";
import { CanvaAuthProvider } from "./auth.js";
import { createCanvaClient } from "./client.js";
import { canvaAuthDiagnostic } from "./diagnostics.js";

export type CanvaTool = Pick<Tool, "name" | "inputSchema">;
export type CanvaConnection = {
  status: () => "unconfigured" | "disconnected" | "authorizing" | "connected";
  begin: () => Promise<{ authorizationUrl?: string }>;
  finish: (params: URLSearchParams) => Promise<boolean>;
  disconnect: () => Promise<void>;
  close: () => Promise<void>;
  tools: () => Promise<CanvaTool[]>;
  call: (name: string, args: Record<string, unknown>) => Promise<unknown>;
};

export const createCanvaConnection = (
  credentials?: { clientId: string; clientSecret: string },
  makeSession: typeof createCanvaClient = createCanvaClient,
): CanvaConnection => {
  let session: ReturnType<typeof createCanvaClient> | undefined;
  let provider: CanvaAuthProvider | undefined;
  let state: ReturnType<CanvaConnection["status"]> = credentials ? "disconnected" : "unconfigured";
  let busy = false;
  let epoch = 0;
  const disconnect = async () => {
    epoch++;
    provider?.invalidateCredentials("all");
    const previous = session;
    provider = undefined; session = undefined;
    state = credentials ? "disconnected" : "unconfigured";
    previous?.abort();
    try { await previous?.client.close(); } catch { /* Never expose SDK errors. */ }
  };
  return {
    status: () => state,
    async begin() {
      if (busy) throw new Error("Canva authorization is already running.");
      if (!credentials) throw new Error("Canva application credentials are not configured.");
      if (state === "connected") return {};
      busy = true;
      try {
        await disconnect();
        const currentEpoch = epoch;
        provider = new CanvaAuthProvider(credentials);
        session = makeSession(provider);
        try {
          await session.client.connect(session.transport);
          if (epoch !== currentEpoch) throw new Error("Canva connection was closed.");
          state = "connected";
          return {};
        } catch (error) {
          const authorizationUrl = provider.takeAuthorizationUrl();
          if (!(error instanceof UnauthorizedError) || !authorizationUrl) throw new Error("Canva sign-in could not start.");
          state = "authorizing";
          return { authorizationUrl };
        }
      } catch (error) {
        console.warn("[canva-auth]", canvaAuthDiagnostic("start", error));
        await disconnect(); throw new Error("Canva sign-in could not start. Check app configuration and network access.");
      }
      finally { busy = false; }
    },
    async finish(params) {
      if (busy || state !== "authorizing" || !session || !provider || !provider.acceptCallback(params)) {
        console.warn("[canva-auth]", canvaAuthDiagnostic("callback"));
        return false;
      }
      busy = true;
      const currentEpoch = epoch;
      let stage: "token_exchange" | "reconnect" = "token_exchange";
      try {
        if (params.has("error") || !params.get("code")) {
          console.warn("[canva-auth]", canvaAuthDiagnostic("callback"));
          await disconnect(); return false;
        }
        const previous = session;
        const authorizedProvider = provider;
        await previous.transport.finishAuth(params);
        if (epoch !== currentEpoch) throw new Error("Canva connection was closed.");
        // A StreamableHTTP transport is single-use, even when its first handshake
        // ended in an OAuth redirect. Keep the provider, replace the transport/client.
        stage = "reconnect";
        previous.abort();
        try { await previous.client.close(); } catch { /* Already closed after redirect. */ }
        if (epoch !== currentEpoch) throw new Error("Canva connection was closed.");
        session = makeSession(authorizedProvider);
        await session.client.connect(session.transport);
        if (epoch !== currentEpoch) throw new Error("Canva connection was closed.");
        provider.clearPending();
        state = "connected";
        return true;
      } catch (error) {
        console.warn("[canva-auth]", canvaAuthDiagnostic(stage, error));
        await disconnect(); return false;
      }
      finally { busy = false; }
    },
    async disconnect() {
      if (busy) throw new Error("Wait for the current Canva authorization request.");
      await disconnect();
    },
    close: disconnect,
    async tools() {
      if (state !== "connected" || !session) throw new Error("Connect Canva first.");
      return (await session.client.listTools()).tools;
    },
    async call(name, args) {
      if (state !== "connected" || !session) throw new Error("Connect Canva first.");
      return session.client.callTool({ name, arguments: args }, { timeout: 45_000 });
    },
  };
};
