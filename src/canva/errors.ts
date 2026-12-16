// Only messages deliberately written for the user may cross the HTTP boundary.
export class CanvaWorkflowError extends Error {}

export type CanvaProtocolCategory = "tool_unavailable" | "request_rejected" | "unsupported_response" | "copy_not_confirmed";
export class CanvaProtocolError extends Error {
  constructor(readonly category: CanvaProtocolCategory) { super(category); }
}
