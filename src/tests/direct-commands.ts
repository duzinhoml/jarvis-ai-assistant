import { test } from "node:test";
import assert from "node:assert/strict";
import { matchDirectCommand } from "../commands/direct.js";
import { requestHarness } from "./helpers/request-harness.js";

test("coding-session shortcut requires the complete explicit request", async () => {
  const harness = requestHarness();
  for (const input of ["prepare my coding session", "  PREPARE MY CODING SESSION?!  "]) {
    assert.equal(matchDirectCommand(input), "PREPARE_CODING_SESSION");
    const result = await harness.classifyIntent(input, null);
    assert.deepEqual(structuredClone(result), { status: "COMMAND", command: "PREPARE_CODING_SESSION" });
  }
  for (const input of ["Don't prepare my coding session", 'Say "prepare my coding session"',
    "How do I prepare my coding session?", "Prepare my coding session and open Safari"]) {
    assert.equal(matchDirectCommand(input), null);
  }
  const controller = new AbortController();
  controller.abort();
  assert.equal((await harness.classifyIntent("Prepare my coding session", null, [], controller.signal)).status, "CANCELLED");
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("formatting normalization preserves exact routing across whitespace and curly apostrophes", () => {
  for (const [input, command] of [
    ["  What’s   the time ?  ", "GET_TIME"],
    ["What’s\tthe date!", "GET_DATE"],
    ["What’s my   battery level?", "GET_BATTERY"],
    ["open   Safari ?", "OPEN_SAFARI"],
    ["Launch\tGoogle  Chrome!", "OPEN_CHROME"],
    ["Open\nVS Code.", "OPEN_VSCODE"],
    ["Pause   Apple Music!", "PAUSE_MUSIC"],
    ["  Play study   music ?  ", "OPEN_STUDY_MUSIC"],
  ] as const) assert.equal(matchDirectCommand(input), command);
});

test("normalization does not erase negation, quotation marks, or additional actions", () => {
  for (const input of ["Don’t   open Safari!", '"open   Safari"', "‘open Safari’",
    "“open Safari”", "How do I   open Safari?", "Open Safari.  Don’t launch it!",
    "Open Safari\nand Finder", "Say: what’s   the time?", "Resume   Apple Music on Spotify!"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("direct time routing accepts complete supported phrases with case and terminal punctuation", () => {
  for (const input of ["what time is it", "what's the time", "  What time is it?  ",
    "WHAT'S THE TIME!", "What time is it...?!"]) {
    assert.equal(matchDirectCommand(input), "GET_TIME");
  }
});

test("direct date routing accepts complete supported phrases with case and terminal punctuation", () => {
  for (const input of ["what date is it", "what's the date", "  What date is it?  ",
    "WHAT'S THE DATE!", "What date is it...?!"]) {
    assert.equal(matchDirectCommand(input), "GET_DATE");
  }
});

test("date shortcuts reject negation, quoted text, explanations, and combined requests", () => {
  for (const input of ["Don't answer: what date is it?", 'Say "what date is it"',
    '"what\'s the date"', "What does what's the date mean?", "What's the date and time?",
    "What date is it? Open Safari."]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("supported date requests bypass both model providers", async () => {
  const harness = requestHarness();
  for (const input of ["What date is it?", "What's the date!"]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "GET_DATE");
  }
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("direct battery routing accepts only the complete supported phrases", () => {
  for (const input of ["what's my battery level", "what is my battery level", "  WHAT'S MY BATTERY LEVEL?!  ",
    "what's my battery percentage", "what is my battery percentage", "  WHAT’S MY   BATTERY PERCENTAGE?!  "]) {
    assert.equal(matchDirectCommand(input), "GET_BATTERY");
  }
  for (const input of ["Don't answer: what's my battery level?", 'Say "what is my battery level"',
    "What is my battery level and the time?", "What is my battery level? Open Safari.",
    "Explain what is my battery level supposed to mean", "What is a battery?",
    "Don't answer: what's my battery percentage?", 'Say "what is my battery percentage"',
    "What is my battery percentage and the time?", "Explain what is my battery percentage supposed to mean"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("supported battery requests bypass both model providers", async () => {
  const harness = requestHarness();
  for (const input of ["What's my battery level?", "What is my battery level!",
    "What's my battery percentage?", "What is my battery percentage!"]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "GET_BATTERY");
  }
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("direct Safari routing matches only complete launch requests", () => {
  for (const input of ["open safari", "launch safari", "  OPEN SAFARI!  ", "Launch Safari."]) {
    assert.equal(matchDirectCommand(input), "OPEN_SAFARI");
  }
  for (const input of ["Don't open Safari", "How do I open Safari?", 'Say "open safari"',
    '"launch safari"', "If I say open Safari, what happens?", "Open Safari and Finder",
    "Open Safari? Actually don't.", "Do not launch Safari."]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("exact Safari requests bypass providers while other wording reaches the classifier", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Open Safari", "Launch Safari!"]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "OPEN_SAFARI");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Don't open Safari", "How do I open Safari?", 'Say "open safari"']) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("direct Chrome routing matches complete launch requests and rejects modified intents", () => {
  for (const input of ["open chrome", "launch chrome", "open google chrome", "launch google chrome",
    "  OPEN GOOGLE CHROME?!  "]) {
    assert.equal(matchDirectCommand(input), "OPEN_CHROME");
  }
  for (const input of ["Don't open Chrome", "How do I launch Google Chrome?", 'Say "open chrome"',
    '"launch google chrome"', "If I say open Chrome, what happens?", "Open Chrome and Safari",
    "Open Google Chrome? Actually don't.", "Open Chromium"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("all Chrome aliases bypass providers and excluded intents still reach the model", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Open Chrome", "Launch Chrome!", "Open Google Chrome", "Launch Google Chrome."]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "OPEN_CHROME");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Don't open Chrome", "How do I launch Google Chrome?", 'Say "open chrome"']) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("Finder shortcuts match only complete launch requests", () => {
  for (const input of ["open finder", "launch finder", "  OPEN FINDER?!  "]) {
    assert.equal(matchDirectCommand(input), "OPEN_FINDER");
  }
  for (const input of ["Don't open Finder", "How do I open Finder?", 'Say "launch finder"',
    '"open finder"', "If I say open Finder, what happens?", "Open Finder and Chrome",
    "Open Finder? Actually don't.", "Open Finder settings"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("Finder requests skip providers while excluded intents retain model classification", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Open Finder", "Launch Finder!"]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "OPEN_FINDER");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Don't open Finder", "How do I open Finder?", 'Say "launch finder"']) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("VS Code aliases match complete launch requests without broadening application targets", () => {
  for (const input of ["open visual studio code", "launch visual studio code", "open vs code", "launch vs code",
    "  OPEN VISUAL STUDIO CODE?!  "]) {
    assert.equal(matchDirectCommand(input), "OPEN_VSCODE");
  }
  for (const input of ["Don't open VS Code", "How do I launch Visual Studio Code?", 'Say "open vs code"',
    '"launch visual studio code"', "If I say open VS Code, what happens?", "Open VS Code and Finder",
    "Open Visual Studio", "Open VS Code settings", "Open VS Code? Actually don't."]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("VS Code aliases bypass providers while excluded intents still use the model", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Open Visual Studio Code", "Launch Visual Studio Code!", "Open VS Code", "Launch VS Code."]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "OPEN_VSCODE");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Don't open VS Code", "How do I launch Visual Studio Code?", 'Say "open vs code"']) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("direct routing rejects negated, quoted, hypothetical, and explanatory requests", () => {
  for (const input of ["Don't tell me what time it is", "Don't answer: what time is it?",
    'Say "what time is it"', '"what time is it"', "What does what's the time mean?",
    "If I asked what's the time, what would happen?"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("additional actions and unrelated requests do not use the direct shortcut", () => {
  for (const input of ["What time is it? Open Safari.", "What's the time and date?",
    "Explain closures", "What is my favorite color?", "", "   ", "?!"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("supported time requests bypass both model providers", async () => {
  const harness = requestHarness();
  for (const input of ["What time is it?", "What's the time!"]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "GET_TIME");
  }
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("Apple Music shortcuts require exact affirmative requests naming the player", () => {
  assert.equal(matchDirectCommand("  PAUSE APPLE MUSIC!  "), "PAUSE_MUSIC");
  assert.equal(matchDirectCommand("Resume Apple Music."), "RESUME_MUSIC");
  for (const input of ["pause music", "resume music", "Pause Spotify", "Resume YouTube Music",
    "Don't pause Apple Music", "Do not resume Apple Music", "How do I pause Apple Music?",
    'Say "resume apple music"', "Pause Apple Music and open Safari", "Resume Apple Music? Actually don't."]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("Apple Music shortcuts bypass providers while ambiguous requests still reach the model", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const [input, command] of [["Pause Apple Music", "PAUSE_MUSIC"], ["Resume Apple Music!", "RESUME_MUSIC"]]) {
    const result = await harness.classifyIntent(input!, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, command);
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Pause music", "Don't pause Apple Music", "How do I resume Apple Music?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("study music shortcuts match the configured target without accepting generic playback requests", () => {
  for (const input of ["open study music", "play study music", "  PLAY STUDY MUSIC!  "]) {
    assert.equal(matchDirectCommand(input), "OPEN_STUDY_MUSIC");
  }
  for (const input of ["play music", "open music", "Play study music on Spotify", "Don't play study music",
    "How do I open study music?", 'Say "play study music"', "Play study music and open Finder",
    "Pause study music", "Resume study music"]) {
    assert.equal(matchDirectCommand(input), null);
  }
});

test("study music shortcuts bypass providers while excluded requests retain model classification", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Open study music", "Play study music!"]) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "COMMAND");
    if (result.status === "COMMAND") assert.equal(result.command, "OPEN_STUDY_MUSIC");
  }
  assert.equal(harness.calls.primary, 0);
  for (const input of ["Play music", "Don't play study music", "How do I open study music?"]) {
    assert.equal((await harness.classifyIntent(input, null)).status, "NONE");
  }
  assert.equal(harness.calls.primary, 3);
  assert.equal(harness.calls.fallback, 0);
});

test("cancellation takes precedence over direct routing", async () => {
  const harness = requestHarness();
  const controller = new AbortController();
  controller.abort();
  for (const input of ["What time is it?", "What's the date?", "What's my battery level?", "What's my battery percentage?", "Open Safari", "Launch Safari!",
    "Open Chrome", "Launch Chrome", "Open Google Chrome", "Launch Google Chrome", "Open Finder", "Launch Finder",
    "Open Visual Studio Code", "Launch Visual Studio Code", "Open VS Code", "Launch VS Code",
    "Pause Apple Music", "Resume Apple Music", "Open study music", "Play study music"]) {
    const result = await harness.classifyIntent(input, null, [], controller.signal);
    assert.equal(result.status, "CANCELLED");
  }
  assert.deepEqual(harness.calls, { primary: 0, fallback: 0, speech: 0 });
});

test("unmatched wording still reaches model classification", async () => {
  const harness = requestHarness({ primary: async () => ({ status: "completed", output_text: "NONE" }) });
  for (const input of ["Could you tell me the current time?", "Tell me a joke.",
    "Don't answer: what time is it?", 'Say "what time is it"']) {
    const result = await harness.classifyIntent(input, null);
    assert.equal(result.status, "NONE");
  }
  assert.equal(harness.calls.primary, 4);
  assert.equal(harness.calls.fallback, 0);
});
