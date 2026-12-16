import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { VerifiedCelticsGame } from "../celtics/types.js";
import { createCanvaConnection, type CanvaConnection } from "./connection.js";
import { createCanvaApi, type CanvaApi } from "./api.js";
import { CANVA_EDITOR_TEMPLATE_ID } from "./config.js";
import { buildCanvaGameText } from "./scorecard.js";
import { createCanvaRecordStore, type CanvaRecord, type CanvaRecordStore } from "./records.js";
import { CanvaWorkflowError } from "./errors.js";
import { canvaOperationDiagnostic } from "./diagnostics.js";

export type CanvaPublicRecord = Omit<CanvaRecord, "fingerprint" | "copyId">;
export type CanvaService = ReturnType<typeof createCanvaService>;
export const createCanvaService = (options: {
  connection: CanvaConnection; api?: CanvaApi; store?: CanvaRecordStore;
}) => {
  const connection = options.connection;
  const api = options.api ?? createCanvaApi(connection);
  const store = options.store ?? createCanvaRecordStore(fileURLToPath(new URL("../../data/canva-copies.json", import.meta.url)));
  const records = new Map<string, CanvaRecord>();
  let initialized: Promise<void> | undefined;
  let busy = false;
  let closing = false;
  const initialize = () => initialized ??= (async () => {
    for (const record of await store.load()) {
      if (!["saved", "discarded", "needs_review", "copy_ready"].includes(record.status)) {
        record.status = "needs_review";
        record.message = "JARVIS restarted before this Canva operation was confirmed. Inspect the existing copy; no new copy will be made.";
      }
      records.set(record.draftId, record);
    }
  })();
  const persist = () => store.save([...records.values()]);
  const publicRecord = (record: CanvaRecord): CanvaPublicRecord => ({
    draftId: record.draftId, status: record.status, message: record.message,
    ...(record.editUrl ? { editUrl: record.editUrl } : {}),
  });
  const assertIdle = () => { if (closing || busy) throw new CanvaWorkflowError("Wait for the current Canva operation to finish."); };

  return {
    async status() {
      await initialize();
      return { connection: connection.status(), busy, records: [...records.values()].map(publicRecord) };
    },
    async diagnose() {
      assertIdle();
      if (connection.status() !== "connected") return { ready: false, category: "connect_first" };
      try { return await api.diagnose(); }
      catch (error) { return { ready: false, ...canvaOperationDiagnostic("tool_discovery", error) }; }
    },
    async beginAuthorization() { assertIdle(); return connection.begin(); },
    async finishAuthorization(params: URLSearchParams) { if (closing) return false; return connection.finish(params); },
    async disconnect() {
      assertIdle();
      busy = true;
      try {
        await initialize();
        await connection.disconnect();
      } finally { busy = false; }
    },
    async prepareEditorCopy(input: VerifiedCelticsGame) {
      await initialize();
      const text = buildCanvaGameText(input);
      const draftId = `espn-${text.gameId}`;
      const fingerprint = createHash("sha256").update(JSON.stringify({ text,
        home: input.homeTeam, away: input.awayTeam, startsAt: input.startsAt, overtime: input.overtimePeriods,
      })).digest("hex");
      const existing = records.get(draftId);
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new CanvaWorkflowError("This game's verified facts have changed. Review the existing Canva copy manually.");
        return publicRecord(existing);
      }
      assertIdle();
      if (connection.status() !== "connected") throw new CanvaWorkflowError("Connect Canva on your Mac first.");
      if (records.size >= 2000) throw new CanvaWorkflowError("The Canva copy record limit was reached.");
      busy = true;
      try {
        const diagnostic = await api.diagnose();
        if (!diagnostic.checks.some(check => check.operation === "copy-design" && check.available) || closing) throw new Error();
      } catch (error) {
        busy = false;
        console.warn("[canva-operation]", canvaOperationDiagnostic("tool_discovery", error));
        throw new CanvaWorkflowError("The Canva copy capability check failed before any copy request. Reconnect and try again.");
      }
      const record: CanvaRecord = { draftId, fingerprint, status: "preparing",
        message: "Creating a separate two-layer Canva copy. The master will remain untouched; game text will be filled in the Canva editor." };
      records.set(draftId, record);
      try { await persist(); }
      catch { records.delete(draftId); busy = false; throw new CanvaWorkflowError("The Canva copy reservation could not be saved; no copy was requested."); }
      void (async () => {
        try {
          if (closing) throw new Error();
          const copy = await api.copy(CANVA_EDITOR_TEMPLATE_ID);
          record.copyId = copy.id; record.editUrl = copy.editUrl;
          record.status = "copy_ready";
          record.message = "Your tracked Canva copy is ready. Download this game's data, open this copy, and use JARVIS Celtics inside Canva to import, inspect, and fill it. Game text has not been filled or reviewed by JARVIS. Add your photo and export manually.";
          await persist();
        } catch (error) {
          console.warn("[canva-operation]", canvaOperationDiagnostic("copy", error));
          record.status = "needs_review";
          record.message = "The Canva copy result could not be confirmed. Inspect Canva and any available copy link before proceeding. No automatic duplicate will be created.";
          await persist().catch(() => {});
        } finally { busy = false; }
      })();
      return publicRecord(record);
    },
    async close() { closing = true; await connection.close().catch(() => {}); },
  };
};

/** Reads runtime configuration after the workflow entry point loads its local environment. */
export const createConfiguredCanvaService = () => {
  const clientId = process.env.CANVA_CLIENT_ID;
  const clientSecret = process.env.CANVA_CLIENT_SECRET;
  return createCanvaService({ connection: createCanvaConnection(clientId && clientSecret ? { clientId, clientSecret } : undefined) });
};
