import { OAuthError, SdkHttpError, IssuerMismatchError } from "@modelcontextprotocol/client";
import { CanvaProtocolError } from "./errors.js";

// Emit only fixed categories and numeric statuses, never URLs, payloads, or messages.
export const canvaAuthDiagnostic = (stage: "start" | "callback" | "token_exchange" | "reconnect", error?: unknown) => {
  const allowedCodes = ["invalid_client", "invalid_grant", "invalid_request", "invalid_scope", "access_denied", "unauthorized_client", "server_error", "temporarily_unavailable"];
  return {
    stage,
    category: error instanceof IssuerMismatchError ? "issuer_mismatch"
      : error instanceof OAuthError && allowedCodes.includes(error.code) ? error.code
      : error instanceof SdkHttpError ? "http_error"
      : stage === "callback" ? "callback_not_accepted" : "authorization_failed",
    ...(error instanceof SdkHttpError && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? { httpStatus: error.status } : {}),
  };
};

export const canvaOperationDiagnostic = (stage: string, error: unknown) => ({
  stage,
  category: error instanceof CanvaProtocolError ? error.category
    : error instanceof SdkHttpError ? "http_error" : "operation_failed",
  ...(error instanceof SdkHttpError && Number.isInteger(error.status) && error.status >= 100 && error.status <= 599 ? { httpStatus: error.status } : {}),
});
