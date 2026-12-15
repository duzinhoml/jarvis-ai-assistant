import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  disabled = false;
  hidden = true;
  textContent = "";
  src = "";
  href = "";
  children: Element[] = [];
  click: () => Promise<void> = async () => {};
  append(value: Element) { this.children.push(value); }
  replaceChildren() { this.children = []; }
  removeAttribute(name: string) { if (name === "src") this.src = ""; if (name === "href") this.href = ""; }
  addEventListener(_event: string, callback: () => Promise<void>) { this.click = callback; }
}
const id = "12345678-1234-4234-8234-123456789abc";
const draft = {
  id: "espn-123", caption: "Literal <strong>caption</strong>", scorecardSvg: "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
  game: { provider: "espn", gameId: "123", status: "final", sourceUrl: "https://www.espn.com/nba/game/_/gameId/123", verifiedAt: "2026-12-14T12:00:00.000Z" },
};
function harness() {
  const elements = new Map<string, Element>();
  const get = (name: string) => { if (!elements.has(name)) elements.set(name, new Element()); return elements.get(name)!; };
  const requests: { url: string; options: any; resolve: (value: any) => void; reject: (error: Error) => void }[] = [];
  const timers = new Map<number, () => Promise<void>>();
  let timerId = 0;
  const source = readFileSync(new URL("../web/client.js", import.meta.url), "utf8");
  const entry = /^\(\(\) => \{$/m.exec(source);
  assert.ok(entry, "The Celtics browser initializer must be present");
  const code = source.slice(entry.index);
  runInNewContext(code, {
    startCelticsButton: get("start-celtics"), cancelCelticsButton: get("cancel-celtics"),
    celticsStatusText: get("celtics-status"), celticsResultPanel: get("celtics-result"),
    document: { getElementById: get, createElement: () => new Element() },
    crypto: { randomUUID: () => id },
    fetchJson: (url: string, options?: unknown) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject })),
    setTimeout: (callback: () => Promise<void>) => { timers.set(++timerId, callback); return timerId; },
    clearTimeout: (key: number) => timers.delete(key),
  });
  return { get, requests, timers,
    reply(index: number, data: unknown, status = 200) { requests[index]!.resolve({ response: { status, ok: status >= 200 && status < 300 }, data }); },
    async ready() { this.reply(0, { run: null }); this.reply(1, { drafts: [] }); await flush(); },
    async poll() { const [key, callback] = timers.entries().next().value!; timers.delete(key); await callback(); },
  };
}
async function flush() { for (let i = 0; i < 20; i++) await Promise.resolve(); }

test("Celtics browser startup only reads and a new request renders literal caption and image", async () => {
  const h = harness();
  assert.deepEqual(h.requests.map(r => r.url), ["/api/celtics/run", "/api/celtics/drafts"]);
  await h.ready();
  assert.equal(h.get("start-celtics").disabled, false);
  const starting = h.get("start-celtics").click();
  assert.equal(h.requests[2]!.options.headers["x-jarvis-run-id"], id);
  h.reply(2, { run: { id, status: "completed", outcome: { status: "created", draft } } }, 202);
  await starting;
  assert.equal(h.get("celtics-result").hidden, false);
  assert.equal(h.get("celtics-caption").textContent, draft.caption);
  assert.ok(h.get("celtics-scorecard").src.startsWith("data:image/svg+xml"));
  assert.equal(h.get("celtics-source").href, draft.game.sourceUrl);
  h.reply(3, { drafts: [draft] }); await flush();
  assert.equal(h.get("celtics-saved-drafts").children.length, 1);
});

test("Celtics browser recovers a lost start acknowledgement without another POST", async () => {
  const h = harness(); await h.ready();
  const starting = h.get("start-celtics").click();
  h.requests[2]!.reject(new Error("Lost response")); await flush();
  assert.equal(h.requests[3]!.url, `/api/celtics/run/${id}`);
  h.reply(3, { run: { id, status: "running" } }); await starting;
  assert.equal(h.requests.filter(r => r.options?.method === "POST").length, 1);
  assert.equal(h.get("cancel-celtics").disabled, false);
});

test("Celtics browser cancellation waits for terminal status and ignores a late old poll", async () => {
  const h = harness(); await h.ready();
  const starting = h.get("start-celtics").click();
  h.reply(2, { run: { id, status: "running" } }, 202); await starting;
  const oldPoll = h.poll();
  const cancelling = h.get("cancel-celtics").click();
  assert.equal(h.requests[4]!.url, `/api/celtics/run/${id}/cancel`);
  h.reply(4, { run: { id, status: "running" } }, 202); await cancelling;
  assert.equal(h.get("start-celtics").disabled, true);
  h.reply(3, { run: { id, status: "completed", outcome: { status: "created", draft } } }); await oldPoll;
  assert.equal(h.get("celtics-result").hidden, true);
  const finalPoll = h.poll(); h.reply(5, { run: { id, status: "cancelled" } }); await finalPoll;
  assert.equal(h.get("start-celtics").disabled, false);
  assert.match(h.get("celtics-status").textContent, /cancelled/);
  h.reply(6, { drafts: [] }); await flush();
});

test("Celtics browser hides unverified and changed-source results and rejects unsafe source links", async () => {
  for (const outcome of [{ status: "unverified" }, { status: "source_changed", draft }, { status: "created", draft: { ...draft, game: { ...draft.game, sourceUrl: "javascript:alert(1)" } } }]) {
    const h = harness(); await h.ready();
    const starting = h.get("start-celtics").click();
    h.reply(2, { run: { id, status: "completed", outcome } }, 202);
    await flush();
    if (h.requests[3]?.url.includes("/run/")) h.reply(3, { run: { id, status: "completed", outcome } });
    else if (h.requests[3]) h.reply(3, { drafts: [] });
    await starting;
    assert.equal(h.get("celtics-result").hidden, true);
    assert.equal(h.get("celtics-source").href, "");
  }
});
