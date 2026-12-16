import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  download = "";
  remove() {}
  click() {}
  disabled = false; hidden = false; textContent = ""; value = ""; src = ""; href = "";
  children: Element[] = [];
  listeners = new Map<string, () => unknown>();
  addEventListener(event: string, callback: () => unknown) { this.listeners.set(event, callback); }
  append(option: Element) { this.children.push(option); this.value ||= option.value; }
  replaceChildren() { this.children = []; this.value = ""; }
  removeAttribute(name: string) { if (name === "src") this.src = ""; if (name === "href") this.href = ""; }
  fire(event: string) { return this.listeners.get(event)?.(); }
}
const reviewId = "12345678-1234-4234-8234-123456789abc";
function harness(settings: { draftsUnavailable?: boolean; connection?: string; editorData?: unknown } = {}) {
  const elements = new Map<string, Element>();
  const get = (id: string) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id)!; };
  const calls: { path: string; options: any }[] = [];
  let current: any = { connection: settings.connection ?? "connected", busy: false, records: [] };
  let rejectPost = false;
  let timer: (() => unknown) | undefined;
  const downloads: Element[] = [];
  class BrowserURL extends URL {
    static createObjectURL() { return "blob:test-download"; }
    static revokeObjectURL() {}
  }
  runInNewContext(readFileSync(new URL("../web/canva-client.js", import.meta.url), "utf8"), {
    document: { getElementById: get, createElement: () => new Element(), body: { append: (element: Element) => { downloads.push(element); } } }, URL: BrowserURL, Blob, AbortSignal,
    window: { location: { assign: () => {} } },
    setTimeout: (callback: () => unknown) => { timer = callback; return 1; }, clearTimeout: () => { timer = undefined; },
    fetch: async (path: string, options: unknown) => {
      calls.push({ path, options });
      if ((options as any).method === "POST" && rejectPost) throw new Error("Synthetic lost acknowledgement");
      if (path.endsWith("/editor-data")) return { ok: true, json: async () => settings.editorData };
      if (path.endsWith("/drafts") && settings.draftsUnavailable) return {
        ok: false, json: async () => ({ error: "The saved Celtics drafts could not be loaded." }),
      };
      return { ok: true, json: async () => path.endsWith("/drafts") ? { drafts: [{ id: "espn-123", game: { status: "final", startsAt: "2026-12-15T00:30:00.000Z" } }] } : current };
    },
  });
  return { get, calls, downloads, set: (value: unknown) => { current = value; }, losePost: () => { rejectPost = true; },
    poll: () => timer?.(),
  };
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test("Canva Connect stays available when independent Celtics draft loading fails", async () => {
  const h = harness({ draftsUnavailable: true, connection: "disconnected" });
  await flush();
  assert.equal(h.get("canva-connect").disabled, false);
  assert.equal(h.get("canva-prepare").disabled, true);
  assert.match(h.get("canva-status").textContent, /disconnected/);
  assert.match(h.get("canva-drafts-status").textContent, /could not be loaded/);
  await h.get("canva-connect").fire("click");
  assert.equal(h.calls.filter(c => c.path === "/api/canva/connect" && c.options.method === "POST").length, 1);
});

test("Canva browser only reads on startup and exposes no old transaction controls", async () => {
  const h = harness(); await flush();
  assert.deepEqual(h.calls.map(c => c.path), ["/api/canva/status", "/api/celtics/drafts"]);
  assert.equal(h.get("canva-save").listeners.size, 0);
  assert.equal(h.get("canva-discard").listeners.size, 0);
});

test("Canva browser recovers lost mutation acknowledgements with GET only", async () => {
  const h = harness(); await flush();
  h.losePost();
  h.set({ connection: "connected", busy: true, records: [{ draftId: "espn-123", status: "preparing", message: "Preparing" }] });
  await h.get("canva-prepare").fire("click");
  assert.equal(h.calls.filter(c => c.options.method === "POST").length, 1);
  await h.poll();
  assert.equal(h.calls.filter(c => c.options.method === "POST").length, 1);
  assert.equal(h.get("canva-prepare").disabled, true);
});

test("Canva browser refuses unexpected preview hosts and renders upstream strings literally", async () => {
  const h = harness(); await flush();
  h.set({ connection: "connected", busy: false, records: [{ draftId: "espn-123", status: "preview",
    message: "<script>literal</script>", reviewId, beforeUrl: "javascript:alert(1)", afterUrl: "https://attacker.example/preview", editUrl: "javascript:alert(1)" }] });
  await h.get("canva-refresh").fire("click");
  assert.equal(h.get("canva-open").hidden, true);
  assert.equal(h.get("canva-status").textContent, "<script>literal</script>");
});

test("editor copy-ready status shows the tracked link without an automatic text edit", async () => {
  const h = harness(); await flush();
  h.set({ connection: "connected", busy: false, records: [{ draftId: "espn-123", status: "copy_ready", message: "Open and fill in Canva", editUrl: "https://www.canva.com/design/tracked-copy/edit" }] });
  await h.get("canva-refresh").fire("click");
  assert.equal(h.get("canva-open").hidden, false);
  assert.equal(h.get("canva-open").href, "https://www.canva.com/design/tracked-copy/edit");
  assert.match(h.get("canva-status").textContent, /fill in Canva/);
});

test("Canva game-data filename includes the Eastern game date and opponent without changing the payload", async () => {
  const h = harness({ editorData: { kind: "jarvis-canva-scorecard", draftId: "espn-123", text: { date: "DEC 14, 2026", nickname: "TRAIL BLAZERS" } } });
  await flush();
  await h.get("canva-editor-data").fire("click");
  assert.equal(h.downloads.length, 1);
  assert.equal(h.downloads[0]!.download, "2026-12-14-celtics-vs-trail-blazers-espn-123-canva.json");
});

test("a lost copy acknowledgement recovers the copy-ready status instead of reporting a false failure", async () => {
  const h = harness(); await flush(); h.losePost();
  h.set({ connection: "connected", busy: false, records: [{ draftId: "espn-123", status: "copy_ready", message: "Tracked copy is ready", editUrl: "https://www.canva.com/design/recovered/edit" }] });
  await h.get("canva-prepare").fire("click");
  assert.equal(h.get("canva-status").textContent, "Tracked copy is ready");
  assert.equal(h.calls.filter(c => c.options.method === "POST").length, 1);
  assert.equal(h.get("canva-open").hidden, false);
});
