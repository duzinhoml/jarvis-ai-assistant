import { getHandoffRevision } from "../workflows/handoffRevision.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

class Element {
  disabled = true;
  hidden = true;
  value = "";
  textContent = "";
  children: Element[] = [];
  click: () => Promise<void> = async () => {};
  replaceChildren() { this.children = []; }
  append(element: Element) { this.children.push(element); }
  addEventListener(event: string, callback: () => Promise<void>) {
    assert.equal(event, "click");
    this.click = callback;
  }
}

function harness(deferHandoffStartup = false) {
  const elements = new Map(["start-workflow", "cancel-workflow", "workflow-status", "workflow-steps", "workflow-briefing", "session-goal",
    "handoff-content", "save-handoff", "handoff-status", "handoff-updated",
    "handoff-conflict", "handoff-latest-content", "use-latest-handoff"]
    .map(id => [id, new Element()]));
  const requests: { url: string; options: RequestInit | undefined;
    resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
  let startupHandoff: (typeof requests)[number] | undefined;
  const timers = new Map<number, () => Promise<void>>();
  const timeouts = new Map<number, () => void>();
  let timerId = 0;
  const { readHandoffNote, readHandoffSnapshot, loadHandoff, getLoadedRevision } = runInNewContext(readFileSync(new URL("../web/client.js", import.meta.url), "utf8") + "\n({ readHandoffNote, readHandoffSnapshot, loadHandoff, getLoadedRevision: () => loadedHandoffRevision });", {
    document: {
      getElementById: (id: string) => elements.get(id),
      createElement: (tag: string) => { assert.equal(tag, "li"); return new Element(); },
    },
    AbortController,
    fetch: (url: string, options?: RequestInit) => new Promise((resolve, reject) => {
      const request = { url, options, resolve, reject };
      if (url === "/api/handoff" && !startupHandoff && !options?.method) {
        startupHandoff = request;
        if (!deferHandoffStartup) resolve({ ok: true, json: async () => ({ note: null, revision: null }) });
      } else requests.push(request);
      options?.signal?.addEventListener("abort", () => reject(new Error("Synthetic timeout")), { once: true });
    }),
    setTimeout: (callback: () => Promise<void>, delay: number) => {
      const id = ++timerId;
      if (delay === 10000) timeouts.set(id, callback);
      else { assert.equal(delay, 500); timers.set(id, callback); }
      return id;
    },
    clearTimeout: (id: number) => { timers.delete(id); timeouts.delete(id); },
  });
  return {
    requests, timers, timeouts, readHandoffNote, readHandoffSnapshot, loadHandoff, getLoadedRevision,
    startupHandoff: () => startupHandoff!,
    element: (id: string) => elements.get(id)!,
    reply(index: number, run: unknown, status = 200) {
      requests[index]!.resolve({ ok: status >= 200 && status < 300, status,
        json: async () => ({ run }) });
    },
    poll() {
      const [id, callback] = timers.entries().next().value!;
      timers.delete(id); return callback();
    },
  };
}
async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
const running = { id: "synthetic-run", status: "running" };

test("Use latest adopts the reviewed snapshot without saving and supports another conflict", async () => {
  for (const note of [null, { content: "Latest note", updatedAt: "2026-12-13T15:30:00.000Z" }]) {
    const h = harness(); h.reply(0, null); await flush();
    h.element("handoff-content").value = "My stale draft";
    const saving = h.element("save-handoff").click();
    const revision = getHandoffRevision(note);
    h.requests[1]!.resolve({ status: 409, ok: false, json: async () => ({ note, revision }) });
    await saving;
    await h.element("use-latest-handoff").click();
    assert.equal(h.requests.length, 2, "review must not submit a save");
    assert.equal(h.element("handoff-content").value, note?.content ?? "");
    assert.equal(h.element("handoff-updated").textContent, note ? `Last saved: ${new Date(note.updatedAt).toLocaleString()}` : "");
    assert.equal(h.getLoadedRevision(), revision);
    assert.equal(h.element("handoff-conflict").hidden, true);
    assert.equal(h.element("handoff-latest-content").textContent, "");
    assert.equal(h.element("save-handoff").disabled, false);
    await h.element("use-latest-handoff").click();
    assert.equal(h.requests.length, 2);
    h.element("handoff-content").value = "Reviewed draft";
    const next = h.element("save-handoff").click();
    assert.deepEqual(JSON.parse(h.requests[2]!.options?.body as string), { content: "Reviewed draft", expectedRevision: revision });
    const newer = { content: "Another device saved again", updatedAt: "2026-12-13T15:31:00.000Z" };
    h.requests[2]!.resolve({ status: 409, ok: false, json: async () => ({ note: newer, revision: getHandoffRevision(newer) }) });
    await next;
    assert.equal(h.element("handoff-conflict").hidden, false);
    assert.equal(h.element("handoff-content").value, "Reviewed draft");
    assert.equal(h.element("handoff-latest-content").textContent, newer.content);
  }
});

test("handoff conflicts preserve the draft and revision while showing the latest note literally", async () => {
  for (const note of [null, { content: "Latest <strong>note</strong>", updatedAt: "2026-12-13T15:30:00.000Z" }]) {
    const h = harness(); h.reply(0, null); await flush();
    h.element("handoff-content").value = "  My unsaved draft  ";
    h.element("handoff-updated").textContent = "Original timestamp";
    const saving = h.element("save-handoff").click();
    h.requests[1]!.resolve({ status: 409, ok: false, json: async () => ({ note, revision: getHandoffRevision(note) }) });
    await saving;
    assert.equal(h.element("handoff-content").value, "  My unsaved draft  ");
    assert.equal(h.element("handoff-updated").textContent, "Original timestamp");
    assert.equal(h.getLoadedRevision(), null);
    assert.equal(h.element("handoff-conflict").hidden, false);
    assert.equal(h.element("handoff-latest-content").textContent, note?.content ?? "No handoff note is currently saved.");
    assert.equal(h.element("handoff-status").textContent, "A newer handoff is saved. Your draft has not been saved or replaced. Review the latest note below.");
    assert.equal(h.element("handoff-content").disabled, false);
    assert.equal(h.element("save-handoff").disabled, true);
    await h.element("save-handoff").click();
    assert.equal(h.requests.length, 2);
  }
});

test("malformed conflict responses preserve the draft without accepting a revision", async () => {
  const h = harness(); h.reply(0, null); await flush();
  h.element("handoff-content").value = "My draft";
  const saving = h.element("save-handoff").click();
  h.requests[1]!.resolve({ status: 409, ok: false, json: async () => ({ note: null, revision: "invalid" }) });
  await saving;
  assert.equal(h.getLoadedRevision(), null);
  assert.equal(h.element("handoff-content").value, "My draft");
  assert.equal(h.element("handoff-conflict").hidden, true);
  assert.match(h.element("handoff-status").textContent, /Could not confirm/);
});

test("browser snapshot validation accepts a revision matching the note's presence", () => {
  const h = harness();
  const empty = h.readHandoffSnapshot({ note: null, revision: null });
  assert.equal(empty.note, null);
  assert.equal(empty.revision, null);
  const note = { content: "Next: Review.", updatedAt: "2026-12-13T15:30:00.000Z" };
  const snapshot = h.readHandoffSnapshot({ note, revision: "a".repeat(64) });
  assert.equal(snapshot.note, note);
  assert.equal(snapshot.revision, "a".repeat(64));
});

test("browser snapshot validation rejects missing and inconsistent revisions", () => {
  const h = harness();
  const note = { content: "Next: Review.", updatedAt: "2026-12-13T15:30:00.000Z" };
  for (const revision of [undefined, null, 42, "", "A".repeat(64), "a".repeat(63)]) {
    assert.throws(() => h.readHandoffSnapshot({ note, revision }),
      { message: "The server returned an invalid handoff revision." });
  }
  for (const revision of [undefined, "a".repeat(64)]) {
    assert.throws(() => h.readHandoffSnapshot({ note: null, revision }),
      { message: "The server returned an invalid handoff revision." });
  }
});

test("page startup reads workflow and handoff independently without posting actions", async () => {
  const h = harness(true);
  assert.equal(h.requests[0]!.url, "/api/run");
  assert.equal(h.startupHandoff().url, "/api/handoff");
  assert.equal(h.startupHandoff().options?.method, undefined);
  h.reply(0, null); await flush();
  assert.equal(h.element("start-workflow").disabled, false);
  assert.equal(h.element("save-handoff").disabled, true);
  h.startupHandoff().reject(new Error("Synthetic handoff unavailable"));
  await flush();
  assert.equal(h.element("start-workflow").disabled, false);
  assert.equal(h.element("save-handoff").disabled, true);
  assert.equal(h.requests.length, 1);
});

test("startup handoff can load even when workflow status is unavailable", async () => {
  const h = harness(true);
  h.requests[0]!.reject(new Error("Synthetic workflow unavailable"));
  const note = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  h.startupHandoff().resolve({ ok: true, json: async () => ({ note, revision: getHandoffRevision(note) }) });
  await flush();
  assert.equal(h.element("start-workflow").disabled, true);
  assert.equal(h.element("handoff-content").value, note.content);
  assert.equal(h.element("save-handoff").disabled, false);
});

test("handoff save sends JSON once and uses the server-confirmed content and timestamp", async () => {
  const h = harness(); h.reply(0, null); await flush();
  h.element("handoff-content").disabled = false;
  h.element("save-handoff").disabled = false;
  h.element("handoff-content").value = "  Next: Notes.  ";
  const saving = h.element("save-handoff").click();
  assert.equal(h.requests[1]!.url, "/api/handoff");
  assert.equal(h.requests[1]!.options?.method, "POST");
  assert.deepEqual(JSON.parse(h.requests[1]!.options?.body as string), { content: "Next: Notes.", expectedRevision: null });
  assert.equal((h.requests[1]!.options?.headers as Record<string, string>)["x-jarvis-request"], "workflow");
  assert.equal((h.requests[1]!.options?.headers as Record<string, string>)["Content-Type"], "application/json");
  assert.equal(h.element("handoff-content").disabled, true);
  await h.element("save-handoff").click();
  assert.equal(h.requests.length, 2);
  const note = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  h.requests[1]!.resolve({ ok: true, json: async () => ({ note, revision: getHandoffRevision(note) }) });
  await saving;
  assert.equal(h.element("handoff-content").value, note.content);
  assert.equal(h.getLoadedRevision(), getHandoffRevision(note));
  assert.equal(h.element("handoff-updated").textContent, `Last saved: ${new Date(note.updatedAt).toLocaleString()}`);
  assert.equal(h.element("handoff-status").textContent, "Handoff saved. It will be available after refreshing or restarting JARVIS.");
  assert.equal(h.element("save-handoff").disabled, false);
});

test("unconfirmed handoff saves preserve the draft and previous timestamp without replay", async () => {
  for (const failure of ["network", "http", "null", "invalid"] as const) {
    const h = harness(); h.reply(0, null); await flush();
    h.element("handoff-content").disabled = false;
    h.element("save-handoff").disabled = false;
    h.element("handoff-content").value = "  My draft  ";
    h.element("handoff-updated").textContent = "Previous timestamp";
    const saving = h.element("save-handoff").click();
    if (failure === "network") h.requests[1]!.reject(new Error("Synthetic connection loss"));
    else h.requests[1]!.resolve({ ok: failure !== "http", json: async () => ({ note: failure === "null" ? null : {} }) });
    await saving;
    assert.equal(h.element("handoff-content").value, "  My draft  ");
    assert.equal(h.element("handoff-updated").textContent, "Previous timestamp");
    assert.equal(h.getLoadedRevision(), null);
    assert.equal(h.element("handoff-status").textContent, "Could not confirm the save. Your draft is still here; the saved note may have changed.");
    assert.equal(h.element("handoff-content").disabled, false);
    assert.equal(h.element("save-handoff").disabled, false);
    assert.equal(h.requests.length, 2);
  }
});

test("blank and oversized handoff drafts do not issue save requests", async () => {
  for (const content of [" \n ", "x".repeat(2001)]) {
    const h = harness(); h.reply(0, null); await flush();
    h.element("handoff-content").disabled = false;
    h.element("save-handoff").disabled = false;
    h.element("handoff-content").value = content;
    await h.element("save-handoff").click();
    assert.equal(h.requests.length, 1);
    assert.equal(h.element("save-handoff").disabled, false);
    assert.equal(h.element("handoff-status").textContent, "Write a handoff note between 1 and 2000 characters before saving.");
  }
});

test("handoff loading enables the editor only after validating a saved note or null", async () => {
  for (const note of [null, { content: "Done: Goals.\nNext: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" }]) {
    const h = harness(); h.reply(0, null); await flush();
    const pending = h.loadHandoff();
    assert.equal(h.requests[1]!.url, "/api/handoff");
    assert.equal(h.element("handoff-content").disabled, true);
    assert.equal(h.element("save-handoff").disabled, true);
    assert.equal(h.getLoadedRevision(), undefined);
    h.requests[1]!.resolve({ ok: true, json: async () => ({ note, revision: getHandoffRevision(note) }) });
    await pending;
    assert.equal(h.element("handoff-content").value, note?.content ?? "");
    assert.equal(h.getLoadedRevision(), getHandoffRevision(note));
    assert.equal(h.element("handoff-updated").textContent, note ? `Last saved: ${new Date(note.updatedAt).toLocaleString()}` : "");
    assert.equal(h.element("handoff-content").disabled, false);
    assert.equal(h.element("save-handoff").disabled, false);
  }
});

test("handoff loading failures keep editing disabled without disrupting Prepare", async () => {
  for (const failure of ["http", "invalid", "network"] as const) {
    const h = harness(); h.reply(0, null); await flush();
    const pending = h.loadHandoff();
    if (failure === "network") h.requests[1]!.reject(new Error("Synthetic connection failure"));
    else h.requests[1]!.resolve({ ok: failure !== "http", json: async () => failure === "invalid" ? {} : { note: null } });
    await pending;
    assert.equal(h.element("handoff-content").disabled, true);
    assert.equal(h.element("save-handoff").disabled, true);
    assert.equal(h.element("handoff-status").textContent, "Could not load the saved handoff. Refresh the page to try again.");
    assert.equal(h.element("start-workflow").disabled, false);
  }
});

test("browser handoff reader distinguishes absent notes from valid literal content", () => {
  const h = harness();
  assert.equal(h.readHandoffNote({ note: null, revision: null }), null);
  const note = { content: "Next: <strong>React</strong>\nKeep this line.", updatedAt: "2026-12-13T15:30:00.000Z" };
  assert.equal(h.readHandoffNote({ note }), note);
});

test("browser handoff reader safely rejects malformed note responses", () => {
  const h = harness();
  const valid = { content: "Next: Notes.", updatedAt: "2026-12-13T15:30:00.000Z" };
  for (const note of [undefined, [], 42, {}, { ...valid, content: false }, { ...valid, content: " " },
    { ...valid, content: "x".repeat(2001) }, { ...valid, updatedAt: 42 },
    { ...valid, updatedAt: "invalid" }, { ...valid, updatedAt: "2026-12-13T15:30:00Z" }]) {
    assert.throws(() => h.readHandoffNote({ note }), { message: "The server returned an invalid handoff note." });
  }
});

test("browser sends trimmed goal JSON and retains the draft after a connection failure", async () => {
  const h = harness(); h.reply(0, null); await flush();
  h.element("session-goal").value = "  Practice React  ";
  const start = h.element("start-workflow").click();
  const options = h.requests[1]!.options!;
  assert.equal((options.headers as Record<string, string>)["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(options.body as string), { goal: "Practice React" });
  h.element("session-goal").value = "Next goal";
  assert.deepEqual(JSON.parse(options.body as string), { goal: "Practice React" });
  h.requests[1]!.reject(new Error("Synthetic connection failure"));
  await start;
  assert.equal(h.element("session-goal").value, "Next goal");
});

test("browser sends a JSON object for blank goals", async () => {
  const h = harness(); h.reply(0, null); await flush();
  h.element("session-goal").value = " \t\n ";
  const start = h.element("start-workflow").click();
  assert.equal(h.requests[1]!.options?.body, "{}");
  h.reply(1, running, 202); await start;
});

test("browser rejects an oversized goal without starting work or disabling Prepare", async () => {
  const h = harness(); h.reply(0, null); await flush();
  h.element("session-goal").value = "x".repeat(301);
  await h.element("start-workflow").click();
  assert.equal(h.requests.length, 1);
  assert.equal(h.element("start-workflow").disabled, false);
  assert.equal(h.element("workflow-status").textContent, "Keep your session goal to 300 characters or fewer.");
});

test("browser loads status without starting work, then starts and polls to completion", async () => {
  const h = harness();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0]!.url, "/api/run");
  assert.equal(h.requests[0]!.options?.method, undefined);
  h.reply(0, null); await flush();
  assert.equal(h.element("start-workflow").disabled, false);
  assert.equal(h.element("cancel-workflow").disabled, true);
  const started = h.element("start-workflow").click();
  assert.equal(h.element("start-workflow").disabled, true);
  assert.equal(h.requests[1]!.options?.method, "POST");
  assert.equal((h.requests[1]!.options?.headers as Record<string, string>)["x-jarvis-request"], "workflow");
  h.reply(1, running, 202); await started;
  assert.equal(h.timers.size, 1);
  const polled = h.poll();
  assert.equal(h.timers.size, 0);
  const literalText = "<img src=x onerror=alert(1)>";
  h.reply(2, { ...running, status: "completed", result: {
    steps: [{ step: "read_checkpoint", status: "completed", message: literalText }],
    briefing: literalText,
  } }); await polled;
  assert.equal(h.element("workflow-briefing").textContent, literalText);
  assert.match(h.element("workflow-steps").children[0]!.textContent, /<img/);
  assert.equal(h.timers.size, 0);
  assert.equal(h.element("start-workflow").disabled, false);
  assert.equal(h.element("cancel-workflow").disabled, true);
});

test("cancellation invalidates an older status response and waits for confirmed cancellation", async () => {
  const h = harness(); h.reply(0, running); await flush();
  const oldPoll = h.poll();
  const cancelled = h.element("cancel-workflow").click();
  assert.equal(h.requests[2]!.url, "/api/run/synthetic-run/cancel");
  assert.equal(h.requests[2]!.options?.method, "POST");
  h.reply(1, { ...running, status: "completed" }); await oldPoll;
  assert.match(h.element("workflow-status").textContent, /Requesting cancellation/);
  assert.equal(h.element("start-workflow").disabled, true);
  h.reply(2, running, 202); await flush();
  h.reply(3, running); await cancelled;
  assert.equal(h.element("start-workflow").disabled, true);
  assert.equal(h.element("cancel-workflow").disabled, true);
  assert.equal(h.element("workflow-status").textContent,
    "Cancellation requested. Waiting for the workflow to stop.");
  await h.element("cancel-workflow").click();
  assert.equal(h.requests.length, 4, "Pending cancellation cannot be sent twice");
  const finalPoll = h.poll();
  h.reply(4, { ...running, status: "cancelled", result: { steps: [], briefing: "Must stay hidden" } });
  await finalPoll;
  assert.equal(h.element("workflow-briefing").textContent, "");
  assert.equal(h.timers.size, 0);
  assert.equal(h.element("start-workflow").disabled, false);
});

test("start conflict synchronizes with an existing run instead of starting again", async () => {
  const h = harness(); h.reply(0, null); await flush();
  const start = h.element("start-workflow").click();
  await h.element("start-workflow").click();
  assert.equal(h.requests.length, 2);
  h.reply(1, null, 409); await flush();
  assert.equal(h.requests[2]!.options?.method, undefined);
  h.reply(2, running); await start;
  assert.equal(h.element("start-workflow").disabled, true);
  assert.equal(h.element("cancel-workflow").disabled, false);
  assert.equal(h.timers.size, 1);
});

test("requests time out without retrying or claiming an action failed to execute", async () => {
  for (const phase of ["status", "start", "cancel"] as const) {
    const h = harness();
    await flush(); // Allow the independent startup handoff read to finish.
    let action: Promise<void> | undefined;
    if (phase !== "status") {
      h.reply(0, phase === "start" ? null : running); await flush();
      action = h.element(phase === "start" ? "start-workflow" : "cancel-workflow").click();
    }
    assert.equal(h.timeouts.size, 1);
    h.timeouts.values().next().value!();
    await action; await flush();
    assert.equal(h.timeouts.size, 0);
    assert.equal(h.timers.size, 0);
    assert.equal(h.element("start-workflow").disabled, true);
    assert.equal(h.element("cancel-workflow").disabled, true);
    assert.equal(h.requests.length, phase === "status" ? 1 : 2);
    assert.match(h.element("workflow-status").textContent,
      phase === "status" ? /Could not read/ : /Could not confirm/);
  }
});

test("malformed run snapshots fail safely with both actions disabled", async () => {
  for (const run of [undefined, {}, { ...running, status: "unknown" },
    { ...running, result: { steps: "invalid" } },
    { ...running, result: { steps: [null] } },
    { ...running, result: { steps: [], briefing: {} } },
  ]) {
    const h = harness(); h.reply(0, run); await flush();
    assert.equal(h.element("start-workflow").disabled, true);
    assert.equal(h.element("cancel-workflow").disabled, true);
    assert.equal(h.timers.size, 0);
    assert.match(h.element("workflow-status").textContent, /Could not read/);
  }
});

test("an outdated poll error cannot replace cancellation progress", async () => {
  const h = harness(); h.reply(0, running); await flush();
  const oldPoll = h.poll();
  const cancellation = h.element("cancel-workflow").click();
  h.requests[1]!.reject(new Error("Synthetic stale failure")); await oldPoll;
  assert.match(h.element("workflow-status").textContent, /Requesting cancellation/);
  h.reply(2, running, 202); await flush();
  h.reply(3, { ...running, status: "cancelled", result: { steps: [] } }); await cancellation;
  assert.match(h.element("workflow-status").textContent, /workflow was cancelled/);
});

test("a new preparation request clears the previous briefing immediately", async () => {
  const h = harness();
  h.reply(0, { ...running, status: "completed", result: {
    steps: [{ step: "read_checkpoint", status: "completed", message: "Old step" }],
    briefing: "Old briefing",
  } }); await flush();
  const start = h.element("start-workflow").click();
  assert.equal(h.element("workflow-briefing").textContent, "");
  assert.equal(h.element("workflow-steps").children.length, 0);
  h.reply(1, { ...running, id: "next-run" }, 202); await start;
});

test("cancellation conflict refreshes the completed outcome without retrying cancellation", async () => {
  const h = harness(); h.reply(0, running); await flush();
  const cancellation = h.element("cancel-workflow").click();
  h.reply(1, null, 409); await flush();
  assert.equal(h.requests[2]!.url, "/api/run");
  h.reply(2, { ...running, status: "completed", result: { steps: [], briefing: "Ready" } });
  await cancellation; await flush();
  assert.equal(h.element("workflow-status").textContent, "Your coding session is ready.");
  assert.equal(h.requests.length, 3);
});

test("failed status requests disable actions and stop polling", async () => {
  const h = harness(); h.reply(0, running); await flush();
  const poll = h.poll();
  h.requests[1]!.reject(new Error("Synthetic connection failure")); await poll;
  assert.equal(h.element("start-workflow").disabled, true);
  assert.equal(h.element("cancel-workflow").disabled, true);
  assert.equal(h.timers.size, 0);
  assert.match(h.element("workflow-status").textContent, /Could not read/);
});

test("lost start and cancellation responses do not retry actions or claim success", async () => {
  for (const action of ["start", "cancel"] as const) {
    const h = harness(); h.reply(0, action === "start" ? null : running); await flush();
    const pending = h.element(action === "start" ? "start-workflow" : "cancel-workflow").click();
    h.requests[1]!.reject(new Error("Synthetic lost response")); await pending;
    assert.equal(h.requests.length, 2);
    assert.equal(h.timers.size, 0);
    assert.equal(h.element("start-workflow").disabled, true);
    assert.equal(h.element("cancel-workflow").disabled, true);
    assert.match(h.element("workflow-status").textContent, /Could not confirm/);
  }
});
