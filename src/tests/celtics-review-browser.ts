import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  constructor(public tagName = "") {}
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  querySelectorAll(tag: string): Element[] {
    return this.children.flatMap(child => [...(child.tagName === tag ? [child] : []), ...child.querySelectorAll(tag)]);
  }
  disabled = true; hidden = false; textContent = ""; value = ""; src = ""; href = "";
  naturalWidth = 1080; naturalHeight = 1350;
  files: any[] = [];
  children: Element[] = [];
  listeners = new Map<string, () => unknown>();
  decode = async () => {};
  get options() { return this.children; }
  addEventListener(event: string, callback: () => unknown) { this.listeners.set(event, callback); }
  append(...children: Element[]) { for (const child of children) { this.children.push(child); this.value ||= child.value; } }
  replaceChildren(...children: Element[]) { this.children = children; this.value = children[0]?.value ?? ""; }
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

const harness = (settings: { review?: any; imageFails?: boolean; readFails?: boolean; drafts?: any[];
  renderStatus?: number; waitForRender?: Promise<void>; waitForDraftSync?: Promise<void>; suggestions?: any[]; previewFails?: boolean } = {}) => {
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
  let readyDraft: ((event: { detail: { draftId: string } }) => void) | undefined;
  let draftReads = 0;
  class BrowserURL extends URL {
    static createObjectURL() { return `blob:test-${sequence++}`; }
    static revokeObjectURL(url: string) { revoked.push(url); }
  }
  const json = (status: number, data: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => structuredClone(data) });
  runInNewContext(readFileSync(new URL("../web/review-client.js", import.meta.url), "utf8"), {
    document: { getElementById: get, createElement: (tag: string) => new Element(tag) }, URL: BrowserURL, AbortSignal, AbortController,
    window: { addEventListener: (event: string, callback: (event?: any) => void) => {
      if (event === "pagehide") pagehide = callback;
      if (event === "pageshow") pageshow = callback;
      if (event === "jarvis:celtics-draft-ready") readyDraft = callback;
    } },
    fetch: async (path: string, options: any) => {
      calls.push({ path, options });
      if (path.includes("/photos/")) {
        const suggestion = { id: "789", draftId: "espn-123", sourceUrl: "https://www.instagram.com/p/synthetic/",
          postedAt: "2026-12-17T02:00:00.000Z", caption: "Photo <strong>caption</strong>", opponentMentioned: false };
        if (path.endsWith("/suggestions")) return json(200, { status: "available", suggestions: settings.suggestions ?? [suggestion] });
        if (path.includes("/previews/")) return settings.previewFails ? json(503, {}) : json(200, {
          status: "available", preview: { ...suggestion, id: "12345678-1234-4234-8234-123456789abc", width: 1080, height: 1350 },
        });
        return { status: 200, ok: true, headers: { get: () => "image/png" }, blob: async () => ({ size: 100, type: "image/png" }) };
      }
      if (options.method === "POST") {
        const rendering = path.endsWith("/render");
        const upload = path.endsWith("/image") || rendering;
        if (rendering) {
          await settings.waitForRender;
          if (options.signal.aborted) throw new Error("Request cancelled");
          if (settings.renderStatus) return json(settings.renderStatus, { error: "Synthetic render failure" });
        }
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
      if (path === "/api/celtics/drafts") {
        draftReads++;
        if (draftReads > 1) await settings.waitForDraftSync;
        return json(200, { drafts: settings.drafts ?? [savedGame("123"), savedGame("456")] });
      }
      if (path.includes("/images/")) return {
        status: 200, ok: true, headers: { get: () => "image/png" }, blob: async () => ({ size: 100, type: "image/png" }),
      };
      return json(200, { review: current });
    },
  });
  const selectFile = (file = { name: "finished.png", type: "image/png", size: 100, hash: "a".repeat(64) }) => {
    get("post-review-file").value = `C:\\fakepath\\${file.name}`;
    get("post-review-file").files = [file]; get("post-review-file").fire("change"); return file;
  };
  const selectPhoto = (photo = { name: "photo.jpg", type: "image/jpeg", size: 100, hash: "c".repeat(64) }) => {
    get("post-review-photo").value = `C:\\fakepath\\${photo.name}`;
    get("post-review-photo").files = [photo]; get("post-review-photo").fire("change"); return photo;
  };
  return { get, calls, revoked, selectFile, selectPhoto, current: () => current, set: (value: any) => { current = value; },
    announce: (draftId: string) => readyDraft?.({ detail: { draftId } }), draftReads: () => draftReads,
    loseReply: () => { lostReply = true; }, pagehide: () => pagehide?.(), pageshow: () => pageshow?.({ persisted: true }) };
};
const flush = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };
const posts = (h: ReturnType<typeof harness>) => h.calls.filter(call => call.options.method === "POST");

test("ready-game announcements add sorted options without disturbing a staged photo or review", async () => {
  const settings = { drafts: [savedGame("123")], review: initialReview() };
  const h = harness(settings); await flush();
  h.selectPhoto();
  const image = h.get("post-review-image").src;
  const notice = h.get("post-review-status").textContent;
  const newer = savedGame("789"); newer.game.startsAt = "2026-12-19T00:00:00.000Z";
  settings.drafts.push(newer);
  h.announce("espn-789"); await flush();
  assert.deepEqual(h.get("post-review-draft").options.map(option => option.value), ["espn-789", "espn-123"]);
  assert.equal(h.get("post-review-draft").value, "espn-123");
  assert.equal(h.get("post-review-photo").value, "C:\\fakepath\\photo.jpg");
  assert.equal(h.get("post-review-image").src, image);
  assert.equal(h.get("post-review-status").textContent, notice);
  assert.equal(h.get("post-review-approve").disabled, true);
  assert.equal(posts(h).length, 0);
  const reads = h.draftReads();
  h.announce("espn-789"); await flush(); assert.equal(h.draftReads(), reads);
});

test("failed automatic list reads preserve review state and retry on later announcements", async () => {
  const settings = { drafts: [savedGame("123")], readFails: false };
  const h = harness(settings); await flush(); h.selectFile();
  settings.drafts.push(savedGame("789")); settings.readFails = true;
  h.announce("espn-789"); await flush();
  assert.equal(h.get("post-review-draft").options.length, 1);
  assert.equal(h.get("post-review-file").value, "C:\\fakepath\\finished.png");
  settings.readFails = false; h.announce("espn-789"); await flush();
  assert.equal(h.get("post-review-draft").options.length, 2);
  assert.equal(h.get("post-review-file").value, "C:\\fakepath\\finished.png");
});

test("automatic list synchronization ignores invalid IDs and validates every returned draft", async () => {
  const settings = { drafts: [savedGame("123")] };
  const h = harness(settings); await flush();
  h.announce("bad-id"); await flush(); assert.equal(h.draftReads(), 1);
  settings.drafts.push(savedGame("789"), savedGame("789"));
  h.announce("espn-789"); await flush();
  assert.equal(h.get("post-review-draft").options.length, 1);
  settings.drafts.pop(); h.announce("espn-789"); await flush();
  assert.equal(h.get("post-review-draft").options.length, 2);
});

test("concurrent announcements share one list read and page exit ignores its late reply", async () => {
  let finish!: () => void;
  const settings = { drafts: [savedGame("123")], waitForDraftSync: new Promise<void>(resolve => { finish = resolve; }) };
  const h = harness(settings); await flush(); settings.drafts.push(savedGame("789"));
  h.announce("espn-789"); h.announce("espn-789");
  assert.equal(h.draftReads(), 2);
  h.pagehide(); finish(); await flush();
  assert.equal(h.get("post-review-draft").options.length, 1);
});

test("a first saved game becomes selectable without automatically opening a review", async () => {
  const settings = { drafts: [] as any[] };
  const h = harness(settings); await flush(); settings.drafts.push(savedGame("789"));
  h.announce("espn-789"); await flush();
  assert.equal(h.get("post-review-draft").disabled, false);
  assert.equal(h.get("post-review-draft").value, "");
  assert.equal(h.get("post-review-draft").options[0]!.value, "espn-789");
  assert.equal(h.get("post-review-result").hidden, true);
});

async function loadCandidate(h: ReturnType<typeof harness>) {
  h.get("post-review-find-photos").fire("click"); await flush();
  const card = h.get("post-review-photo-suggestions").children[0]!;
  card.querySelectorAll("button")[0]!.fire("click"); await flush();
  return card;
}

test("Instagram preview selection prepares its PNG and keeps approval manual", async () => {
  const h = harness({ review: initialReview() }); await flush();
  const card = await loadCandidate(h);
  assert.equal(card.querySelectorAll("p")[1]!.textContent, "Photo <strong>caption</strong>");
  assert.equal(card.querySelectorAll("img").length, 1);
  assert.equal(card.querySelectorAll("button")[0]!.disabled, true);
  const use = card.querySelectorAll("button")[1]!;
  use.fire("click");
  assert.equal(use.attributes["aria-pressed"], "true");
  assert.equal(h.get("post-review-approve").disabled, true);
  h.get("post-review-approve").fire("click"); await flush();
  assert.equal(posts(h).filter(call => call.path.endsWith("/decision")).length, 0);
  assert.equal(h.get("post-review-prepare").disabled, false);
  h.get("post-review-prepare").fire("click"); await flush();
  const render = posts(h).find(call => call.path.endsWith("/render"))!;
  assert.equal(render.options.body.type, "image/png");
  assert.equal(render.options.headers["Content-Type"], "image/png");
  assert.equal(render.options.headers["x-jarvis-review-revision"], initialReview().revision);
  assert.equal(h.current().status, "awaiting_review");
});

test("clearing or replacing a selected candidate restores the correct controls", async () => {
  const h = harness({ review: initialReview() }); await flush();
  const card = await loadCandidate(h);
  const use = card.querySelectorAll("button")[1]!;
  use.fire("click");
  h.get("post-review-clear-photo").fire("click");
  assert.equal(use.attributes["aria-pressed"], "false");
  assert.equal(h.get("post-review-prepare").disabled, true);
  assert.equal(h.get("post-review-approve").disabled, false);
  use.fire("click"); h.selectFile();
  assert.equal(h.get("post-review-prepare").disabled, true);
  assert.equal(h.get("post-review-import").disabled, false);
  use.fire("click"); h.selectPhoto();
  assert.equal(use.attributes["aria-pressed"], "false");
  assert.equal(h.get("post-review-prepare").disabled, false);
});

test("game changes release previews and cannot prepare the previous game's candidate", async () => {
  const h = harness(); await flush();
  const card = await loadCandidate(h);
  const use = card.querySelectorAll("button")[1]!;
  use.fire("click");
  h.get("post-review-draft").value = "espn-456";
  h.get("post-review-draft").fire("change"); await flush();
  assert.equal(h.get("post-review-photo-suggestions").children.length, 0);
  assert.equal(h.revoked.length, 1);
  use.fire("click");
  assert.equal(h.get("post-review-prepare").disabled, true);
});

test("failed previews leave local photo preparation available", async () => {
  const h = harness({ previewFails: true }); await flush();
  const card = await loadCandidate(h);
  assert.equal(card.querySelectorAll("img").length, 0);
  assert.equal(card.querySelectorAll("button")[0]!.disabled, false);
  assert.match(h.get("post-review-photo-search-status").textContent, /could not be loaded/);
  h.selectPhoto();
  assert.equal(h.get("post-review-prepare").disabled, false);
});

test("malformed photo suggestions are rejected before creating any cards", async () => {
  const h = harness({ suggestions: [{ id: "789", sourceUrl: "javascript:alert(1)" }] }); await flush();
  h.get("post-review-find-photos").fire("click"); await flush();
  assert.equal(h.get("post-review-photo-suggestions").children.length, 0);
  assert.match(h.get("post-review-photo-search-status").textContent, /could not be loaded/);
  assert.equal(h.get("post-review-find-photos").disabled, false);
});

test("valid selections keep their native filenames visible until cleared or replaced", async () => {
  const h = harness(); await flush();
  h.selectPhoto();
  assert.equal(h.get("post-review-photo").value, "C:\\fakepath\\photo.jpg");
  h.selectFile();
  assert.equal(h.get("post-review-photo").value, "");
  assert.equal(h.get("post-review-file").value, "C:\\fakepath\\finished.png");
  h.selectPhoto();
  assert.equal(h.get("post-review-file").value, "");
  assert.equal(h.get("post-review-photo").value, "C:\\fakepath\\photo.jpg");
  h.get("post-review-clear-photo").fire("click");
  assert.equal(h.get("post-review-photo").value, "");
});

test("photo selection alone never uploads; preparation sends raw photo and leaves approval manual", async () => {
  const h = harness(); await flush();
  const selected = h.selectPhoto();
  assert.equal(posts(h).length, 0);
  assert.equal(h.get("post-review-prepare").disabled, false);
  h.get("post-review-prepare").fire("click"); await flush();
  assert.equal(posts(h).length, 1);
  const call = posts(h)[0]!;
  assert.equal(call.path, "/api/celtics/reviews/espn-123/render");
  assert.equal(call.options.body, selected);
  assert.equal(call.options.headers["Content-Type"], "image/jpeg");
  assert.equal(call.options.headers["x-jarvis-review-revision"], "none");
  assert.equal(h.current().status, "awaiting_review");
  assert.equal(h.get("post-review-image").hidden, false);
  assert.match(h.get("post-review-status").textContent, /Post prepared/);
});

test("staged photo blocks decisions and is mutually exclusive with finished PNG selection", async () => {
  const h = harness({ review: initialReview() }); await flush();
  h.selectFile(); h.selectPhoto();
  assert.equal(h.get("post-review-import").disabled, true);
  assert.equal(h.get("post-review-approve").disabled, true);
  h.get("post-review-needs-review").fire("click"); await flush();
  assert.equal(posts(h).length, 0);
  h.selectFile();
  assert.equal(h.get("post-review-prepare").disabled, true);
  assert.equal(h.get("post-review-import").disabled, false);
  h.selectPhoto(); h.get("post-review-clear-photo").fire("click");
  assert.equal(h.get("post-review-approve").disabled, false);
  assert.equal(h.get("post-review-prepare").disabled, true);
});

test("invalid photo types, mismatched MIME types, empty files and oversized files cannot render", async () => {
  const h = harness(); await flush();
  for (const file of [
    { name: "photo.heic", type: "image/heic", size: 100 },
    { name: "photo.png", type: "image/jpeg", size: 100 },
    { name: "photo.jpg", type: "image/jpeg", size: 0 },
    { name: "photo.jpg", type: "image/jpeg", size: 10_485_761 },
  ]) {
    h.selectPhoto({ ...file, hash: "c".repeat(64) });
    assert.equal(h.get("post-review-prepare").disabled, true);
    h.get("post-review-prepare").fire("click"); await flush();
  }
  assert.equal(posts(h).length, 0);
});

test("render sends current revision, recovers lost replies by GET and never repeats the POST", async () => {
  const h = harness({ review: { ...initialReview(), status: "approved" } }); await flush();
  h.selectPhoto(); h.loseReply();
  h.get("post-review-prepare").fire("click"); await flush();
  assert.equal(posts(h).length, 1);
  assert.equal(posts(h)[0]!.options.headers["x-jarvis-review-revision"], initialReview().revision);
  assert.equal(h.current().status, "awaiting_review");
  assert.match(h.get("post-review-status").textContent, /outcome was not confirmed/);
});

test("render conflicts reload the latest review and failed preparation preserves it", async () => {
  const h = harness({ review: initialReview() }); await flush();
  h.selectPhoto();
  h.set({ ...initialReview(), revision: "d".repeat(64), status: "approved" });
  h.get("post-review-prepare").fire("click"); await flush();
  assert.equal(posts(h).length, 1);
  assert.equal(h.current().status, "approved");
  assert.match(h.get("post-review-status").textContent, /changed on another device/);
  const failed = harness({ review: initialReview(), renderStatus: 500 }); await flush();
  failed.selectPhoto(); failed.get("post-review-prepare").fire("click"); await flush();
  assert.equal(posts(failed).length, 1);
  assert.deepEqual(failed.current(), initialReview());
  assert.match(failed.get("post-review-status").textContent, /outcome was not confirmed/);
});

test("busy preparation blocks duplicate clicks; navigation aborts it and restored page reloads", async () => {
  let finish!: () => void;
  const h = harness({ waitForRender: new Promise<void>(resolve => { finish = resolve; }) }); await flush();
  h.selectPhoto(); h.get("post-review-prepare").fire("click");
  h.get("post-review-prepare").fire("click");
  assert.equal(posts(h).length, 1);
  assert.equal(h.get("post-review-draft").disabled, true);
  h.pagehide();
  assert.equal(posts(h)[0]!.options.signal.aborted, true);
  finish(); await flush();
  h.pageshow(); await flush();
  assert.equal(h.current(), null);
  assert.equal(h.get("post-review-prepare").disabled, true);
});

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
