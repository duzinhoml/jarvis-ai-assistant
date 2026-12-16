import type { CanvaConnection, CanvaTool } from "./connection.js";
import { isCanvaUrl } from "./auth.js";
import { CanvaProtocolError } from "./errors.js";

export type JsonObject = Record<string, unknown>;
export const object = (value: unknown): JsonObject | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : undefined;

export const readCanvaResult = (value: unknown): JsonObject => {
  const result = object(value);
  if (!result || result.isError) throw new CanvaProtocolError("request_rejected");
  const structured = object(result.structuredContent);
  if (structured) return structured;
  if (Array.isArray(result.content)) {
    for (const item of result.content) {
      const block = object(item);
      if (block?.type === "text" && typeof block.text === "string") {
        try { const parsed = object(JSON.parse(block.text)); if (parsed) return parsed; } catch { /* Not structured data. */ }
      }
    }
    throw new CanvaProtocolError("unsupported_response");
  }
  return result;
};

// Tool schemas are discovered at runtime. We do not give an LLM arbitrary tool access.
export const createCanvaApi = (connection: Pick<CanvaConnection, "call" | "tools">) => {
  let tools: CanvaTool[] | undefined;
  const tool = async (name: string) => {
    tools ??= await connection.tools();
    const match = tools.find(t => t.name.replaceAll("_", "-") === name);
    if (!match) throw new CanvaProtocolError("tool_unavailable");
    return match;
  };
  const call = async (name: string, args: JsonObject) => {
    const definition = await tool(name);
    if (object(definition.inputSchema.properties)?.user_intent) args.user_intent =
      "Create a separate copy of the approved Celtics Hustle source; do not edit the original or any text.";
    return readCanvaResult(await connection.call(definition.name, args));
  };
  return {
    async diagnose() {
      tools = await connection.tools();
      const available = tools.some(t => t.name.replaceAll("_", "-") === "copy-design");
      return { ready: available,
        availableToolNames: tools.map(t => t.name).filter(name => /^[A-Za-z0-9_.:-]{1,100}$/.test(name)),
        checks: [{ operation: "copy-design", available }],
      };
    },
    async copy(templateId: string) {
      const result = await call("copy-design", { design_id: templateId });
      const design = object(result.design);
      const id = design?.id;
      const editUrl = object(design?.urls)?.edit_url;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id) || id === templateId ||
        typeof editUrl !== "string" || !isCanvaUrl(editUrl)) throw new CanvaProtocolError("copy_not_confirmed");
      return { id, editUrl };
    },
  };
};
export type CanvaApi = ReturnType<typeof createCanvaApi>;
