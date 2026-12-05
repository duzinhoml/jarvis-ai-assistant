import { test } from "node:test";
import assert from "node:assert/strict";
import { hasConversationalOpening, hasRoutingAction, hasRoutingSubject, canRouteConversation, hasPersonalReference, hasQuestionOpening, hasStoredMemoryReference, hasCurrentStatusReference } from "../commands/conversational.js";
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

test("personal references match complete words without regard to capitalization", () => {
  for (const word of ["my", "mine", "me", "our", "ours", "us", "your", "yours", "you", "i"]) {
    assert.equal(hasPersonalReference(`How does ${word.toUpperCase()} relate to this?`), true);
  }
  assert.equal(hasPersonalReference("How does my saved preference affect your answers?"), true);
});

test("personal reference matching preserves general topics and substring boundaries", () => {
  for (const input of ["How does a closure work?", "How does memory allocation work?",
    "How does a mouse communicate?", "How does resource management work?",
    "Explain a young mineral sample"]) {
    assert.equal(hasPersonalReference(input), false);
  }
});

test("how-does questions recognize complete openings and require a nonempty topic", () => {
  for (const input of ["How does a closure work?", "  HOW   DOES memory allocation work?  ", "how\tdoes\na promise work?"]) {
    assert.equal(hasQuestionOpening(input), true);
  }
  for (const input of ["", "how does", "how does   ", "how doesn't a closure work?", "how doesit work?",
    "how do", "Explain how does a closure work", "What are closures?"]) {
    assert.equal(hasQuestionOpening(input), false);
  }
});

test("question opening detection alone does not approve personal or mixed requests", () => {
  assert.equal(hasQuestionOpening("How does my battery work?"), true);
  assert.equal(hasQuestionOpening("How does a closure work, and open Safari?"), true);
});

test("general how-does questions qualify while personal, status, and mixed requests retain classification", () => {
  for (const input of ["How does a closure work?", "How does memory allocation work?", "  HOW\tDOES a promise work?  "]) {
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["How does my saved preference affect your answers?", "How does a closure help me?",
    "How does our rover work?", "How does the battery status look?", "How does Safari work?",
    "How does a closure work, and open Finder?", "How does memory work? Forget my favorite color.",
    "How does a closure work, then pause Apple Music?", "How does"]) {
    assert.equal(canRouteConversation(input), false);
  }
});

test("eligible how-does questions bypass providers regardless of previous local context", async () => {
  const harness = requestHarness();
  for (const input of ["How does a closure work?", "How does a promise work?"]) {
    assert.equal((await harness.classifyIntent(input, "OPEN_SAFARI", ["favorite color"])).status, "NONE");
  }
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("excluded questions retain model routing and personal fact recall still uses its existing route", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["How does my saved preference affect your answers?", "How does Safari work?",
    "How does a closure work, and open Finder?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  const recall = await harness.classifyIntent("What is my favorite color?", null, ["favorite color"]);
  assert.equal(recall.status, "MEMORY");
  if (recall.status === "MEMORY") {
    assert.equal(recall.command.action, "recall");
    if (recall.command.action === "recall") assert.equal(recall.command.key, "favorite color");
  }
  assert.equal(harness.calls.primary, 4);
  assert.equal(harness.calls.fallback, 0);
});

test("cancellation still precedes question shortcuts and prior teaching openings keep their behavior", async () => {
  const harness = requestHarness();
  const controller = new AbortController();
  controller.abort();
  assert.equal((await harness.classifyIntent("How does a closure work?", null, [], controller.signal)).status, "CANCELLED");
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
  for (const input of ["Teach me closures", "Help me understand promises", "Walk me through computer memory",
    "Explain my favorite color"]) {
    assert.equal(canRouteConversation(input), true);
  }
});

test("how-do openings accept general questions and require complete words and a topic", () => {
  for (const input of ["How do closures work?", "HOW\tDO promises work?", "How do computers process information?"]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["how do", "how do   ", "how dogs work", "how doing works", "how don't closures work?"]) {
    assert.equal(hasQuestionOpening(input), false);
  }
});

test("how-do questions preserve first-person, status, and action exclusions", () => {
  for (const input of ["How do I prefer coffee?", "How do I open Safari?", "How do my saved preferences work?",
    "How do batteries affect the battery status?", "How do closures work? Open Finder.",
    "How do closures work, and forget the saved preference?"]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
});

test("how-do questions bypass classification only when eligible", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["How do closures work?", "How do promises work?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["How do I prefer coffee?", "How do I open Safari?", "How do my saved preferences work?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await harness.classifyIntent("How do closures work?", null, [], controller.signal)).status, "CANCELLED");
  assert.equal(harness.calls.primary, 3);
});
test("stored-memory references match complete case-insensitive words", () => {
  for (const word of ["saved", "stored", "remembered", "fact", "facts", "preference", "preferences", "profile", "profiles"]) {
    assert.equal(hasStoredMemoryReference(`What is the ${word.toUpperCase()}?`), true);
  }
});

test("stored-memory reference detection preserves unrelated words and general topics", () => {
  for (const input of ["How does a closure work?", "What is memory allocation?", "Explain factorials",
    "How does a factory work?", "Describe profiled performance", "What is preferring one algorithm over another?"]) {
    assert.equal(hasStoredMemoryReference(input), false);
  }
});

test("stored-memory exclusions apply to question routes while preserving existing conversational openings", () => {
  for (const input of ["How does the saved preference affect responses?", "How do stored facts work?",
    "How does the remembered profile work?"]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(hasPersonalReference(input), false);
    assert.equal(canRouteConversation(input), false);
  }
  assert.equal(canRouteConversation("How does a closure work?"), true);
  assert.equal(canRouteConversation("How do promises work?"), true);
  assert.equal(canRouteConversation("Explain stored preferences"), true);
});

test("stored-memory questions reach the model while general questions bypass it", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["How does a closure work?", "How do promises work?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["How does the saved preference affect responses?", "How do stored facts work?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 2);
  assert.equal(harness.calls.fallback, 0);
});

test("current-status references use complete case-insensitive words", () => {
  for (const word of ["now", "today", "current", "currently", "clock", "day", "charge", "charged", "power", "level"]) {
    assert.equal(hasCurrentStatusReference(`How does the ${word.toUpperCase()} relate?`), true);
  }
  for (const input of ["How does acknowledgment work?", "How do concurrent tasks work?",
    "How does a daylight sensor work?", "How do empowered teams work?"]) {
    assert.equal(hasCurrentStatusReference(input), false);
  }
});

test("status exclusions apply only to question eligibility and leave ordinary explanations unchanged", () => {
  assert.equal(canRouteConversation("How does a closure work?"), true);
  for (const input of ["How does the current charge look?", "How do the power and level relate?",
    "How does the clock work?"]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
  assert.equal(canRouteConversation("Explain electric charge"), true);
});

test("status-related question openings retain model classification", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  assert.equal((await harness.classifyIntent("How does a closure work?", null)).status, "NONE");
  assert.equal(harness.calls.primary, 0);
  for (const input of ["How does the current charge look?", "How does the clock work?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 2);
  assert.equal(harness.calls.fallback, 0);
});

test("what-is openings require a complete phrase and nonempty topic", () => {
  for (const input of ["What is a closure?", "WHAT\tIS memory allocation?", "  what   is a promise?  "]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["what is", "what is   ", "what isn't a promise?", "what island is this?", "what isthis?"]) {
    assert.equal(hasQuestionOpening(input), false);
  }
});

test("what-is questions retain personal, saved-memory, status, and action exclusions", () => {
  for (const input of ["What is my favorite color?", "What is the saved test phrase?", "What is the current charge?",
    "What is the battery status?", "What is a closure? Open Safari.", "What is your name?"]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
});

test("general definitions bypass providers while excluded what-is requests retain classification", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["What is a closure?", "What is a promise?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["What is the saved test phrase?", "What is the current charge?", "What is your name?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("what's questions normalize curly apostrophes and require a complete opening with a topic", () => {
  for (const input of ["What's a closure?", "What’s a promise?", "  WHAT’S\ta closure?  "]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["what's", "what’s   ", "whats a closure?", "what'sa closure?", '"what\'s a closure?"']) {
    assert.equal(hasQuestionOpening(input), false);
  }
});

test("contracted question openings preserve personal, memory, status, and action exclusions", () => {
  for (const input of ["What’s my favorite color?", "What's the saved test phrase?", "What’s the current charge?",
    "What's the battery level?", "What’s your name?", "What's a closure? Open Safari."]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
});

test("contracted general questions bypass providers while direct routes and memory recall retain priority", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["What's a closure?", "What’s a promise?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  const time = await harness.classifyIntent("What’s the time?", null);
  assert.equal(time.status, "COMMAND");
  if (time.status === "COMMAND") assert.equal(time.command, "GET_TIME");
  assert.equal(harness.calls.primary, 0);
  const recall = await harness.classifyIntent("What's my favorite color?", null, ["favorite color"]);
  assert.equal(recall.status, "MEMORY");
  if (recall.status === "MEMORY") assert.equal(recall.command.action, "recall");
  assert.equal(harness.calls.primary, 1);
  assert.equal((await harness.classifyIntent("What's the saved test phrase?", null)).status, "NONE");
  assert.equal(harness.calls.primary, 2);
});

test("how-is and how's openings normalize formatting and require a topic", () => {
  for (const input of ["How is a closure useful?", "How's a promise useful?", "HOW’S\tcomputer memory organized?",
    "  how   is a closure useful?  "]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), true);
  }
  for (const input of ["how is", "how's   ", "how’s", "how island works", "how'sa closure useful?",
    "how isn't a closure useful?"]) {
    assert.equal(hasQuestionOpening(input), false);
  }
});

test("how-is and contracted questions preserve all question-route exclusions", () => {
  for (const input of ["How's my battery?", "How is the current charge?", "How’s the saved preference used?",
    "How is your name pronounced?", "How is Safari doing?", "How is a closure useful? Open Finder."]) {
    assert.equal(hasQuestionOpening(input), true);
    assert.equal(canRouteConversation(input), false);
  }
});

test("how-is questions bypass providers only when eligible and still respect cancellation", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["How is a closure useful?", "How’s a promise useful?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["How's my battery?", "How is the current charge?", "How’s the saved preference used?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  const controller = new AbortController();
  controller.abort();
  assert.equal((await harness.classifyIntent("How is a closure useful?", null, [], controller.signal)).status, "CANCELLED");
  assert.equal(harness.calls.primary, 3);
});
