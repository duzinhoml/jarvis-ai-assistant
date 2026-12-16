import { mkdir, readFile, rename, writeFile, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { isCanvaUrl } from "./auth.js";
import { object } from "./api.js";

export type CanvaRecordStatus = "preparing" | "copy_ready" | "preview" | "saving" | "saved" | "discarding" | "discarded" | "needs_review";
export type CanvaRecord = {
  draftId: string; fingerprint: string; status: CanvaRecordStatus; message: string;
  copyId?: string; editUrl?: string;
};
export type CanvaRecordStore = {
  load: () => Promise<CanvaRecord[]>;
  save: (records: CanvaRecord[]) => Promise<void>;
};

const statuses = ["preparing", "copy_ready", "preview", "saving", "saved", "discarding", "discarded", "needs_review"];
export const createCanvaRecordStore = (path: string): CanvaRecordStore => ({
  async load() {
    let source: string;
    try { source = await readFile(path, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw new Error("Canva copy records could not be read."); }
    try {
      if (source.length > 2_000_000) throw new Error();
      const root = object(JSON.parse(source));
      if (root?.version !== 1 || !Array.isArray(root.records) || root.records.length > 2000) throw new Error();
      const ids = new Set<string>();
      return root.records.map(value => {
        const r = object(value);
        if (!r || typeof r.draftId !== "string" || !/^espn-[0-9]+$/.test(r.draftId) || ids.has(r.draftId) ||
          typeof r.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(r.fingerprint) ||
          !statuses.includes(String(r.status)) || typeof r.message !== "string" || r.message.length > 500 ||
          (r.copyId !== undefined && (typeof r.copyId !== "string" || !/^[A-Za-z0-9_-]+$/.test(r.copyId))) ||
          (r.editUrl !== undefined && (typeof r.editUrl !== "string" || !isCanvaUrl(r.editUrl)))) throw new Error();
        ids.add(r.draftId);
        return { draftId: r.draftId, fingerprint: r.fingerprint, status: r.status as CanvaRecordStatus,
          message: r.message, ...(typeof r.copyId === "string" ? { copyId: r.copyId } : {}),
          ...(typeof r.editUrl === "string" ? { editUrl: r.editUrl } : {}),
        };
      });
    } catch { throw new Error("Canva copy records are invalid. Existing copies were left untouched."); }
  },
  async save(records) {
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify({ version: 1, records }, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
      await rename(temporary, path);
    } finally { await unlink(temporary).catch(() => {}); }
  },
});
