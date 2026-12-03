import { test } from "node:test";
import assert from "node:assert/strict";
import { hasConversationalOpening, hasRoutingAction, hasRoutingSubject, canRouteConversation } from "../commands/conversational.js";
import { requestHarness } from "./helpers/request-harness.js";

test("conversation candidates recognize supported openings with a nonempty topic", () => {
  for (const input of ["Explain closures", "Define a promise", "  EXPLAIN   computers  ",
    "define\tlexical scope", "explain\nhow computers work"]) {
    assert.equal(hasConversationalOpening(input), true);
  }
});

test("conversation openings require a complete opening word and a topic", () => {
  for (const input of ["", "   ", "explain", "DEFINE   ", "explainable software",
    "defined behavior", "explain: closures", "Open Safari", "What time is it?"]) {
    assert.equal(hasConversationalOpening(input), false);
  }
});

test("opening detection alone does not exclude mixed requests", () => {
  assert.equal(hasConversationalOpening("Explain closures and open Safari"), true);
  assert.equal(hasConversationalOpening("Define a promise, then forget my favorite color"), true);
});

test("routing actions are detected as complete case-insensitive words", () => {
  for (const action of ["open", "launch", "play", "pause", "resume", "remember", "save", "store", "update", "forget", "clear", "delete", "erase"]) {
    assert.equal(hasRoutingAction(`Explain closures and ${action.toUpperCase()} something.`), true);
  }
});

test("action matching does not reject words that only contain an action substring", () => {
  for (const input of ["Explain display technology", "Define closure", "Explain storefront architecture",
    "Explain launchers", "Define updated state", "Explain forgetfulness", "Explain clearly written code"]) {
    assert.equal(hasRoutingAction(input), false);
  }
});

test("quoted and negated action mentions retain conservative routing detection", () => {
  assert.equal(hasRoutingAction('Explain what "open Safari" means'), true);
  assert.equal(hasRoutingAction("Explain closures; don't delete my history"), true);
});

test("routing subjects match complete case-insensitive status and application words", () => {
  for (const subject of ["time", "date", "battery", "charging", "history", "safari", "chrome", "finder", "music"]) {
    assert.equal(hasRoutingSubject(`Explain ${subject.toUpperCase()} status.`), true);
  }
});

test("VS Code subject aliases accept whitespace between complete words", () => {
  for (const input of ["Explain Visual Studio Code", "Explain VS Code", "Define VISUAL\tSTUDIO   CODE",
    "Explain vs\ncode features"]) {
    assert.equal(hasRoutingSubject(input), true);
  }
});

test("subject detection does not reject unrelated words or ordinary programming topics", () => {
  for (const input of ["Explain computer memory", "Define closure", "Explain runtime behavior",
    "Explain dated examples", "Explain musicology", "Explain finderish naming",
    "Explain Visual Studio codecs", "Define VS coders"]) {
    assert.equal(hasRoutingSubject(input), false);
  }
});

test("combined conversational routing accepts clear explanation and definition requests", () => {
  for (const input of ["Explain JavaScript closures in two sentences.", "Define a promise",
    "  EXPLAIN\tcomputer memory  ", "Explain display technology", "Define lexical scope"]) {
    assert.equal(canRouteConversation(input), true);
  }
});

test("combined routing retains model classification for actions, command subjects, and unsupported openings", () => {
  for (const input of ["Explain closures and open Safari", "Define a promise, then forget my favorite color",
    "Explain closures and tell me the battery status", "Explain how to clear conversation history",
    'Explain what "launch VS Code" means', "Define the current date", "Explain compile time",
    "What time is it?", "Tell me more about it", "Explain", "Define   ", "Explainable software"]) {
    assert.equal(canRouteConversation(input), false);
  }
});

test("eligible conversations return NONE without either classification provider", async () => {
  const harness = requestHarness();
  for (const input of ["Explain JavaScript closures in two sentences.", "Define a promise", "Explain computer memory"]) {
    assert.equal((await harness.classifyIntent(input, "OPEN_SAFARI", ["favorite color"])).status, "NONE");
  }
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("cancellation precedes a conversational shortcut", async () => {
  const harness = requestHarness();
  const controller = new AbortController();
  controller.abort();
  assert.equal((await harness.classifyIntent("Explain closures", null, [], controller.signal)).status, "CANCELLED");
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("mixed requests and unsupported openings still contact the classifier", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  const inputs = ["Explain closures and open Safari", "Define a promise, then forget my favorite color",
    "Explain the battery status", "Explain how to clear conversation history", "Tell me a joke", "How about Finder?"];
  for (const input of inputs) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, inputs.length);
  assert.equal(harness.calls.fallback, 0);
});

test("direct commands and explicit memory listing retain priority", async () => {
  const harness = requestHarness();
  const direct = await harness.classifyIntent("What time is it?", null);
  assert.equal(direct.status, "COMMAND");
  if (direct.status === "COMMAND") assert.equal(direct.command, "GET_TIME");
  const memory = await harness.classifyIntent("What do you remember about me?", null);
  assert.equal(memory.status, "MEMORY");
  if (memory.status === "MEMORY") assert.equal(memory.command.action, "list");
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("describe and teach-me openings require a topic and preserve word boundaries", () => {
  for (const input of ["Describe computer memory", "Teach me JavaScript closures", "  TEACH\tME   promises  "]) {
    assert.equal(hasConversationalOpening(input), true);
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["describe", "teach me", "teach me   ", "described behavior", "teach methods", "teach meow tricks"]) {
    assert.equal(hasConversationalOpening(input), false);
  }
});

test("new openings retain action and subject exclusions", () => {
  for (const input of ["Describe how to open Safari", "Teach me how to delete conversation history",
    "Describe my battery status", "Teach me closures and remember my favorite color",
    "Describe VS Code", "Teach me how to resume Apple Music"]) {
    assert.equal(hasConversationalOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
});

test("new eligible openings bypass providers and excluded wording still uses classification", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Describe computer memory", "Teach me JavaScript closures"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Describe my battery status", "Teach me how to open Safari"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 2);
  assert.equal(harness.calls.fallback, 0);
});

test("help-understand and walkthrough openings require complete phrases with a topic", () => {
  for (const input of ["Help me understand closures", "Walk me through promises", "HELP\tME  UNDERSTAND lexical scope",
    "walk\nme\tthrough computer memory"]) {
    assert.equal(hasConversationalOpening(input), true);
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["help me understand", "walk me through   ", "help me understanding closures",
    "walk me throughout promises", "walk through closures", "help understand promises"]) {
    assert.equal(hasConversationalOpening(input), false);
  }
});

test("new multiword openings preserve status, command, and memory exclusions", () => {
  for (const input of ["Help me understand my battery status", "Walk me through how to open Safari",
    "Help me understand closures, then save my favorite color", "Walk me through clearing chat history",
    "Help me understand VS Code", "Walk me through how to resume Apple Music"]) {
    assert.equal(hasConversationalOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
});

test("help and walkthrough requests bypass providers only when eligible", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Help me understand closures", "Walk me through promises"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Help me understand my battery status", "Walk me through how to open Safari"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 2);
  assert.equal(harness.calls.fallback, 0);
});
