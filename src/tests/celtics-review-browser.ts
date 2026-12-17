import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  disabled = true; hidden = false; textContent = ""; value = ""; src = ""; href = "";
  naturalWidth = 1080; naturalHeight = 1350;
  files: any[] = [];
  children: Element[] = [];
  listeners = new Map<string, () => unknown>();
  decode = async () => {};
  get options() { return this.children; }
  addEventListener(event: string, callback: () => unknown) { this.listeners.set(event, callback); }
  append(child: Element) { this.children.push(child); this.value ||= child.value; }
  replaceChildren() { this.children = []; this.value = ""; }
  removeAttribute(name: string) { if (name === "src") this.src = ""; if (name === "href") this.href = ""; }
  fire(event: string) { return this.listeners.get(event)?.(); }
}
const savedGame = (id: string) => ({ id: `espn-${id}`, caption: "Verified <strong>caption</strong>", game: {
  provider: "espn", gameId: id, status: "final", startsAt: "2026-12-13T20:00:00.000Z", verifiedAt: "2026-12-14T12:00:00.000Z",
  sourceUrl: `https://www.espn.com/nba/game/_/gameId/${id}`,
  homeTeam: { id: "17", displayName: "Brooklyn Nets", score: 105 },
  awayTeam: { id: "2", displayName: "Boston Celtics", score: 115 },
} });
const initialReview = () => ({ draftId: "espn-123", imageSha256: "a".repeat(64), caption: "Snapshot <img> caption",
  revision: "b".repeat(64), updatedAt: "2026-12-17T12:00:00.000Z", status: "awaiting_review" });

const harness = (settings: { review?: any; imageFails?: boolean; readFails?: boolean; drafts?: any[] } = {}) => {
  const elements = new Map<string, Element>();
  const get = (id: string) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id)!; };
  get("post-review-image").decode = async () => { if (settings.imageFails) throw new Error("Image unavailable"); };
  let current: any = settings.review ?? null;
  let lostReply = false;
  let sequence = 1;
  const calls: { path: string; options: any }[] = [];
  const revoked: string[] = [];
  let pagehide: (() => void) | undefined;
  let pageshow: ((event: { persisted: boolean }) => void) | undefined;
  class BrowserURL extends URL {
    static createObjectURL() { return `blob:test-${sequence++}`; }
    static revokeObjectURL(url: string) { revoked.push(url); }
  }
  const json = (status: number, data: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => structuredClone(data) });
  runInNewContext(readFileSync(new URL("../web/review-client.js", import.meta.url), "utf8"), {
    document: { getElementById: get, createElement: () => new Element() }, URL: BrowserURL, AbortSignal,
    window: { addEventListener: (event: string, callback: (event?: any) => void) => {
      if (event === "pagehide") pagehide = callback;
      if (event === "pageshow") pageshow = callback;
    } },
    fetch: async (path: string, options: any) => {
      calls.push({ path, options });
      if (options.method === "POST") {
        const upload = path.endsWith("/image");
        const body = upload ? null : JSON.parse(options.body);
        const revision = upload ? options.headers["x-jarvis-review-revision"] : body.expectedRevision;
        if (revision !== (current?.revision ?? "none")) return json(409, { status: "conflict", review: current });
        const sameImage = upload && current && current.imageSha256 === (options.body.hash ?? "a".repeat(64));
        current = { ...(current ?? initialReview()),
          ...(upload ? { imageSha256: options.body.hash ?? "a".repeat(64), caption: savedGame("123").caption,
            status: sameImage ? current.status : "awaiting_review" } : { status: body.status }),
          revision: (sequence++).toString(16).padStart(64, "0"),
        };
        if (lostReply) { lostReply = false; throw new Error("Lost mutation reply"); }
        return json(200, { status: sameImage ? "existing" : "saved", review: current });
      }
      if (settings.readFails) throw new Error("Unavailable");
      if (path === "/api/celtics/drafts") return json(200, { drafts: settings.drafts ?? [savedGame("123"), savedGame("456")] });
      if (path.includes("/images/")) return {
        status: 200, ok: true, headers: { get: () => "image/png" }, blob: async () => ({ size: 100, type: "image/png" }),
      };
      return json(200, { review: current });
    },
  });
  const selectFile = (file = { name: "finished.png", type: "image/png", size: 100, hash: "a".repeat(64) }) => {
    get("post-review-file").files = [file]; get("post-review-file").fire("change"); return file;
  };
  return { get, calls, revoked, selectFile, current: () => current, set: (value: any) => { current = value; },
    loseReply: () => { lostReply = true; }, pagehide: () => pagehide?.(), pageshow: () => pageshow?.({ persisted: true }) };
};
const flush = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };
const posts = (h: ReturnType<typeof harness>) => h.calls.filter(call => call.options.method === "POST");

test("post review startup only reads; file selection alone cannot import or approve", async () => {
  const h = harness(); await flush();
  assert.equal(posts(h).length, 0);
  assert.equal(h.get("post-review-draft").children.length, 2);
  assert.equal(h.get("post-review-approve").disabled, true);
  const selected = h.selectFile();
  assert.equal(posts(h).length, 0);
  assert.equal(h.get("post-review-import").disabled, false);
  await h.get("post-review-import").fire("click"); await flush();
  assert.equal(posts(h).length, 1);
  assert.equal(posts(h)[0]!.options.body, selected);
  assert.equal(posts(h)[0]!.options.headers["x-jarvis-review-revision"], "none");
  assert.equal(h.get("post-review-approve").disabled, false);
  assert.equal(h.get("post-review-caption").textContent, savedGame("123").caption);
});

test("loaded posts display caption snapshots literally and decisions use the displayed revision", async () => {
  const h = harness({ review: initialReview() }); await flush();
  assert.equal(h.get("post-review-caption").textContent, "Snapshot <img> caption");
  assert.equal(h.get("post-review-source").href, savedGame("123").game.sourceUrl);
  assert.equal(h.get("post-review-image").hidden, false);
  assert.equal(h.get("post-review-approve").disabled, false);
  h.get("post-review-approve").fire("click"); await flush();
  assert.deepEqual(JSON.parse(posts(h)[0]!.options.body), { status: "approved", expectedRevision: initialReview().revision });
  assert.match(h.get("post-review-decision").textContent, /Approved/);
  assert.match(h.get("post-review-status").textContent, /Nothing was published/);
});

test("a selected replacement blocks decisions until imported or cleared", async () => {
  const h = harness({ review: initialReview() }); await flush();
  h.selectFile();
  assert.equal(h.get("post-review-approve").disabled, true);
  h.get("post-review-approve").fire("click"); await flush();
  assert.equal(posts(h).length, 0);
  h.get("post-review-clear-file").fire("click");
  assert.equal(h.get("post-review-approve").disabled, false);
  assert.equal(h.get("post-review-import").disabled, true);
});

test("failed image preview blocks approval but allows Needs review", async () => {
  const h = harness({ review: initialReview(), imageFails: true }); await flush();
  assert.equal(h.get("post-review-approve").disabled, true);
  assert.equal(h.get("post-review-needs-review").disabled, false);
  h.get("post-review-approve").fire("click"); await flush();
  assert.equal(posts(h).length, 0);
  h.get("post-review-needs-review").fire("click"); await flush();
  assert.equal(h.current().status, "needs_review");
});

test("stale decisions reload the latest review without repeating the POST", async () => {
  const h = harness({ review: initialReview() }); await flush();
  h.set({ ...initialReview(), revision: "c".repeat(64), status: "needs_review" });
  h.get("post-review-approve").fire("click"); await flush();
  assert.equal(posts(h).length, 1);
  assert.equal(h.current().status, "needs_review");
  assert.match(h.get("post-review-status").textContent, /changed on another device/);
  assert.match(h.get("post-review-decision").textContent, /Needs review/);
});

test("lost write replies recover by reading, with no duplicate upload or decision", async () => {
  const h = harness(); await flush();
  h.selectFile(); h.loseReply();
  h.get("post-review-import").fire("click"); await flush();
  assert.equal(posts(h).length, 1);
  assert.match(h.get("post-review-status").textContent, /outcome was not confirmed/);
  assert.equal(h.get("post-review-approve").disabled, false);
  h.loseReply(); h.get("post-review-approve").fire("click"); await flush();
  assert.equal(posts(h).length, 2);
  assert.match(h.get("post-review-decision").textContent, /Approved/);
});

test("invalid file choices and untrusted source links do not enable mutations", async () => {
  const h = harness(); await flush();
  h.selectFile({ name: "wrong.jpg", type: "image/jpeg", size: 100, hash: "a".repeat(64) });
  assert.equal(h.get("post-review-import").disabled, true);
  assert.match(h.get("post-review-status").textContent, /Nothing was uploaded/);
  const bad = savedGame("123"); bad.game.sourceUrl = "javascript:alert(1)";
  const unsafe = harness({ drafts: [bad] }); await flush();
  assert.equal(unsafe.get("post-review-result").hidden, true);
  assert.equal(unsafe.get("post-review-approve").disabled, true);
  assert.equal(unsafe.get("post-review-source").href, "");
});

test("refresh failures disable decisions while leaving refresh available", async () => {
  const h = harness({ readFails: true }); await flush();
  assert.equal(h.get("post-review-approve").disabled, true);
  assert.equal(h.get("post-review-import").disabled, true);
  assert.equal(h.get("post-review-refresh").disabled, false);
  assert.match(h.get("post-review-status").textContent, /could not be loaded/);
});

test("page exit releases image URLs", async () => {
  const h = harness({ review: initialReview() }); await flush();
  const url = h.get("post-review-image").src;
  h.pagehide();
  assert.ok(h.revoked.includes(url));
  assert.equal(h.get("post-review-approve").disabled, true);
  h.pageshow(); await flush();
  assert.equal(h.get("post-review-image").hidden, false);
  assert.equal(h.get("post-review-approve").disabled, false);
});
