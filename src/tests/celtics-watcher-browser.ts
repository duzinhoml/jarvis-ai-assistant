import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function harness(readyDraftId: string | null = null) {
  const elements = new Map<string, { disabled: boolean; textContent: string; listener?: () => void }>();
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, { disabled: true, textContent: "" });
    return elements.get(id)!;
  };
  const events = new Map<string, (event?: unknown) => void>();
  const timers = new Map<number, () => void>();
  const calls: { path: string; options: any }[] = [];
  const announcements: { type: string; detail: { draftId: string } }[] = [];
  let timerId = 0;
  let fail = false;
  let loseReply = false;
  let malformed = false;
  const status = { enabled: false, checking: false, lastCheckedAt: null, readyDraftId, message: "The Celtics watcher is off." };
  runInNewContext(readFileSync(new URL("../web/watcher-client.js", import.meta.url), "utf8"), {
    document: { getElementById: (id: string) => Object.assign(get(id), {
      addEventListener: (_event: string, listener: () => void) => { get(id).listener = listener; },
    }) },
    window: {
      addEventListener: (event: string, listener: (event?: unknown) => void) => events.set(event, listener),
      dispatchEvent: (event: { type: string; detail: { draftId: string } }) => { announcements.push(structuredClone(event)); return true; },
    },
    CustomEvent: class {
      detail: unknown;
      constructor(public type: string, options: { detail: unknown }) { this.detail = options.detail; }
    },
    AbortController, AbortSignal,
    setTimeout(callback: () => void, delay: number) { assert.equal(delay, 5000); timers.set(++timerId, callback); return timerId; },
    clearTimeout(id: number) { timers.delete(id); },
    fetch: async (path: string, options: any) => {
      calls.push({ path, options });
      if (fail) throw new Error("Synthetic failure");
      if (path.endsWith("/start")) status.enabled = true;
      if (path.endsWith("/stop")) status.enabled = false;
      if (loseReply && options.method === "POST") { loseReply = false; throw new Error("Lost reply"); }
      return { ok: true, json: async () => ({ watcher: malformed ? { ...status, readyDraftId: "javascript:bad" } : structuredClone(status) }) };
    },
  });
  return { get, calls, timers, status, events, announcements,
    click: (name: string) => get(`celtics-watcher-${name}`).listener?.(),
    fail: (value: boolean) => { fail = value; }, lose: () => { loseReply = true; }, malformed: () => { malformed = true; },
  };
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test("ready drafts are announced on valid status reads, including repeated polls", async () => {
  const h = harness("espn-123"); await flush();
  assert.deepEqual(h.announcements, [{ type: "jarvis:celtics-draft-ready", detail: { draftId: "espn-123" } }]);
  const [id, callback] = h.timers.entries().next().value!;
  h.timers.delete(id); callback(); await flush();
  assert.equal(h.announcements.length, 2);
  h.status.readyDraftId = "espn-456";
  h.click("refresh"); await flush();
  assert.equal(h.announcements.at(-1)!.detail.draftId, "espn-456");
  assert.equal(h.calls.every(call => call.options.method === "GET"), true);
});

test("null, malformed and unavailable watcher states do not announce drafts", async () => {
  const h = harness(); await flush();
  assert.equal(h.announcements.length, 0);
  h.status.readyDraftId = "espn-123"; h.malformed(); h.click("refresh"); await flush();
  assert.equal(h.announcements.length, 0);
  h.fail(true); h.click("refresh"); await flush();
  assert.equal(h.announcements.length, 0);
});

test("lost action reply recovery also announces the ready saved draft", async () => {
  const h = harness("espn-123"); await flush();
  h.announcements.length = 0; h.lose(); h.click("start"); await flush();
  assert.equal(h.announcements.length, 1);
  assert.equal(h.announcements[0]!.detail.draftId, "espn-123");
  h.events.get("pagehide")!();
  assert.equal(h.timers.size, 0);
});

test("watcher page only reads on startup and explicitly enables/stops", async () => {
  const h = harness(); await flush();
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0]!.options.method, "GET");
  assert.equal(h.get("celtics-watcher-start").disabled, false);
  assert.equal(h.get("celtics-watcher-stop").disabled, true);
  h.click("start"); await flush();
  assert.equal(h.calls[1]!.options.headers["x-jarvis-request"], "workflow");
  assert.equal(h.get("celtics-watcher-stop").disabled, false);
  assert.equal(h.timers.size, 1);
  h.click("stop"); await flush(); assert.equal(h.status.enabled, false);
});

test("lost watcher mutation reply is recovered by GET without repeating POST", async () => {
  const h = harness(); await flush(); h.lose();
  h.click("start"); await flush();
  assert.equal(h.calls.filter(call => call.options.method === "POST").length, 1);
  assert.equal(h.calls.at(-1)!.options.method, "GET");
  assert.equal(h.get("celtics-watcher-stop").disabled, false);
  assert.match(h.get("celtics-watcher-status").textContent, /not confirmed/);
});

test("unavailable or invalid status disables mutations and refresh recovers", async () => {
  const h = harness(); await flush(); h.fail(true);
  h.click("refresh"); await flush();
  assert.equal(h.get("celtics-watcher-start").disabled, true);
  assert.equal(h.get("celtics-watcher-stop").disabled, true);
  assert.equal(h.get("celtics-watcher-refresh").disabled, false);
  h.fail(false); h.click("refresh"); await flush();
  assert.equal(h.get("celtics-watcher-start").disabled, false);
  h.malformed(); h.click("refresh"); await flush();
  assert.equal(h.get("celtics-watcher-start").disabled, true);
});

test("page exit cancels browser polling without stopping the watcher", async () => {
  const h = harness(); await flush(); h.click("start"); await flush();
  const before = h.calls.length;
  h.events.get("pagehide")!();
  assert.equal(h.timers.size, 0);
  assert.equal(h.calls.length, before);
  assert.equal(h.status.enabled, true);
  h.events.get("pageshow")!({ persisted: true }); await flush();
  assert.equal(h.calls.at(-1)!.options.method, "GET");
  assert.equal(h.get("celtics-watcher-stop").disabled, false);
});

test("background polling leaves available buttons enabled", async () => {
  const h = harness(); await flush();
  for (const enabled of [false, true]) {
    if (enabled) { h.click("start"); await flush(); }
    const [id, callback] = h.timers.entries().next().value!;
    h.timers.delete(id); callback();
    assert.equal(h.get(enabled ? "celtics-watcher-stop" : "celtics-watcher-start").disabled, false);
    assert.equal(h.get("celtics-watcher-refresh").disabled, false);
    await flush();
    assert.equal(h.timers.size, 1);
  }
});

test("a user stop takes priority over an in-progress background read", async () => {
  const h = harness(); await flush(); h.click("start"); await flush();
  const [id, callback] = h.timers.entries().next().value!;
  h.timers.delete(id); callback();
  const background = h.calls.at(-1)!;
  h.click("stop");
  assert.equal(background.options.signal.aborted, true);
  await flush();
  assert.equal(h.status.enabled, false);
  assert.equal(h.get("celtics-watcher-start").disabled, false);
  assert.equal(h.timers.size, 1);
});
