import { randomBytes, timingSafeEqual } from "node:crypto";
import type {
  OAuthClientProvider, OAuthClientInformationContext, OAuthDiscoveryState,
  StoredOAuthClientInformation, StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { CANVA_REDIRECT_URI } from "./config.js";

export const isCanvaUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password &&
      !url.port && (url.hostname === "canva.com" || url.hostname.endsWith(".canva.com"));
  } catch { return false; }
};

/** Session-only by design. No credential files, token logs, or browser token storage. */
export class CanvaAuthProvider implements OAuthClientProvider {
  private savedTokens: StoredOAuthTokens | undefined;
  private verifier: string | undefined;
  private discovery: OAuthDiscoveryState | undefined;
  private pendingState: { value: string; expiresAt: number; consumed: boolean } | undefined;
  private authorizationUrl: string | undefined;

  constructor(
    private readonly credentials: { clientId: string; clientSecret: string },
    private readonly now: () => number = Date.now,
  ) {}

  // Suppress SDK diagnostics; raw upstream errors can include private request details.
  readonly sdkLogger = {};
  get redirectUrl() { return CANVA_REDIRECT_URI; }
  get clientMetadata() {
    return {
      client_name: "JARVIS Celtics", redirect_uris: [CANVA_REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
      token_endpoint_auth_method: "client_secret_basic",
    };
  }
  clientInformation(context?: OAuthClientInformationContext): StoredOAuthClientInformation {
    const issuer = context?.issuer ?? this.discovery?.authorizationServerMetadata?.issuer;
    if (!issuer || !isCanvaUrl(issuer)) throw new Error("Canva authorization discovery is unavailable.");
    return { client_id: this.credentials.clientId, client_secret: this.credentials.clientSecret, issuer };
  }
  tokens(context?: OAuthClientInformationContext) {
    if (context && this.savedTokens?.issuer !== context.issuer) return undefined;
    return this.savedTokens;
  }
  saveTokens(value: StoredOAuthTokens) {
    if (!value.issuer || !isCanvaUrl(value.issuer)) throw new Error("Untrusted Canva issuer.");
    this.savedTokens = value;
  }
  state() {
    if (!this.pendingState) this.pendingState = {
      value: randomBytes(32).toString("hex"), expiresAt: this.now() + 10 * 60_000, consumed: false,
    };
    return this.pendingState.value;
  }
  redirectToAuthorization(url: URL) {
    if (!isCanvaUrl(url.href)) throw new Error("Untrusted Canva authorization address.");
    this.authorizationUrl = url.href;
  }
  takeAuthorizationUrl() {
    const value = this.authorizationUrl;
    this.authorizationUrl = undefined;
    return value;
  }
  saveCodeVerifier(value: string) { this.verifier = value; }
  codeVerifier() {
    if (!this.verifier) throw new Error("Canva authorization has expired.");
    return this.verifier;
  }
  saveDiscoveryState(value: OAuthDiscoveryState) {
    const metadata = value.authorizationServerMetadata;
    const addresses = [value.authorizationServerUrl, metadata?.issuer,
      metadata?.authorization_endpoint, metadata?.token_endpoint].filter((v): v is string => typeof v === "string");
    if (!metadata || addresses.some(url => !isCanvaUrl(url))) throw new Error("Untrusted Canva authorization discovery.");
    this.discovery = value;
  }
  discoveryState() { return this.discovery; }

  /** Validate before the SDK sees any callback code; reject replay and duplicate parameters. */
  acceptCallback(params: URLSearchParams): boolean {
    const pending = this.pendingState;
    const state = params.get("state");
    if (!pending || pending.consumed || this.now() >= pending.expiresAt || !state ||
      params.getAll("state").length !== 1 || params.getAll("code").length > 1 ||
      params.getAll("error").length > 1 || params.getAll("iss").length > 1) return false;
    const actual = Buffer.from(state);
    const expected = Buffer.from(pending.value);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    pending.consumed = true;
    return true;
  }
  clearPending() { this.pendingState = undefined; this.verifier = undefined; this.authorizationUrl = undefined; }
  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all" || scope === "tokens") this.savedTokens = undefined;
    if (scope === "all" || scope === "verifier") this.clearPending();
    if (scope === "all" || scope === "discovery") this.discovery = undefined;
  }
}
