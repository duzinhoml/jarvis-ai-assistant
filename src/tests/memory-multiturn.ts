import { test } from "node:test";
import assert from "node:assert/strict";
import { deferred, requestHarness } from "./helpers/request-harness.js";
import { getNextMemorySubjectRequest, hasMemoryPronounReference, retrieveMemoryContext } from "../memory/context.js";
import type { ConversationTurn } from "../conversation/history.js";
import { flushVoiceTasks, voiceHarness } from "./helpers/voice-harness.js";

const completedTurn = (input: string): ConversationTurn => ({
  userMessage: input,
  aiResponse: "A simulated answer.",
  completionTimestamp: "2026-12-07T12:00:00.000Z",
});

test("name and purpose variants retain the subject but do not revive it after a command reset", async () => {
  const model = requestHarness({ memoryDebug: "true",
    primary: async () => ({ status: "completed", output_text: "A simulated answer." }) });
  const voice = await voiceHarness({
    memoryFacts: [
      { key: "test_rover_color", value: "blue" },
      { key: "test_rover_name", value: "Amber Kite" },
      { key: "test_rover_purpose", value: "inspecting plants" },
      { key: "test_boat_name", value: "Silver Reed" },
      { key: "test_boat_purpose", value: "surveying lakes" },
    ],
    classify: async input => input === "Recall rover color"
      ? { status: "MEMORY", command: { action: "recall", key: "test_rover_color" } }
      : input === "What time is it?" ? { status: "COMMAND", command: "GET_TIME" }
      : { status: "NONE" },
    conversation: async call => model.processMessage(call.input, call.history,
      call.onSpeaking, () => !call.signal?.aborted, call.facts, call.signal,
      call.onPlaybackRequested, call.memorySubjectRequest),
  });
  try {
    await voice.startCommand("Recall rover color");
    for (const question of ["What's its name?", "What is its purpose?", "What’s its purpose?", "What is its name?"]) {
      await voice.startCommand(question);
    }
    await voice.startCommand("What time is it?");
    await voice.startCommand("What's its name?");
    await voice.startCommand("What is its purpose?");
    const reports = model.logs.filter(args => args[0] === "[memory-retrieval]")
      .map(args => args[1] as { decisions: { key: string; reason: string }[]; selectedCount: number });
    assert.equal(reports.length, 6);
    for (const report of reports.slice(0, 4)) {
      assert.ok(report.decisions.some(item => item.key === "test_rover_name" && item.reason === "selected"));
      assert.ok(report.decisions.some(item => item.key === "test_rover_purpose" && item.reason === "selected"));
      assert.ok(!report.decisions.some(item => item.key.startsWith("test_boat") && item.reason === "selected"));
    }
    assert.ok(reports.slice(4).every(report => report.selectedCount === 0));
    assert.ok(voice.conversations.slice(0, 4).every(call => call.memorySubjectRequest === "test_rover_color"));
  } finally { await voice.shutdown(); }
});

test("contracted color follow-up retains a recalled subject across successive questions and respects reset", async () => {
  const model = requestHarness({ memoryDebug: "true",
    primary: async () => ({ status: "completed", output_text: "A simulated answer." }) });
  const voice = await voiceHarness({
    memoryFacts: [
      { key: "test_rover_purpose", value: "inspecting greenhouse plants" },
      { key: "test_rover_color", value: "blue" },
      { key: "favorite_color", value: "green" },
    ],
    classify: async input => input === "what's my test rover's purpose?"
      ? { status: "MEMORY", command: { action: "recall", key: "test_rover_purpose" } }
      : input === "What time is it?" ? { status: "COMMAND", command: "GET_TIME" }
      : { status: "NONE" },
    conversation: async call => model.processMessage(call.input, call.history,
      call.onSpeaking, () => !call.signal?.aborted, call.facts, call.signal,
      call.onPlaybackRequested, call.memorySubjectRequest),
  });
  try {
    await voice.startCommand("what's my test rover's purpose?");
    await voice.startCommand("what's its color?");
    await voice.startCommand("what about its color?");
    await voice.startCommand("What time is it?");
    await voice.startCommand("what's its color?");
    const reports = model.logs.filter(args => args[0] === "[memory-retrieval]")
      .map(args => args[1] as { decisions: { key: string; reason: string }[]; selectedCount: number });
    assert.equal(reports.length, 3);
    for (const report of reports.slice(0, 2)) {
      assert.ok(report.decisions.some(item => item.key === "test_rover_color" && item.reason === "selected"));
      assert.ok(!report.decisions.some(item => item.key === "favorite_color" && item.reason === "selected"));
    }
    assert.equal(voice.conversations[1]?.memorySubjectRequest, "test_rover_purpose");
    assert.equal(reports[2]?.selectedCount, 0);
  } finally { await voice.shutdown(); }
});

test("an ambiguous purpose question after a local topic break receives no personal facts", async () => {
  const model = requestHarness({ memoryDebug: "true",
    primary: async () => ({ status: "completed", output_text: "What do you mean by its?" }) });
  const voice = await voiceHarness({
    memoryFacts: [
      { key: "test_rover_name", value: "Amber Kite" },
      { key: "test_rover_purpose", value: "inspecting greenhouse plants" },
      { key: "test_boat_purpose", value: "surveying shallow lakes" },
    ],
    classify: async input => input === "Recall rover name"
      ? { status: "MEMORY", command: { action: "recall", key: "test_rover_name" } }
      : input === "What time is it?" ? { status: "COMMAND", command: "GET_TIME" }
      : { status: "NONE" },
    conversation: async call => model.processMessage(call.input, call.history,
      call.onSpeaking, () => !call.signal?.aborted, call.facts, call.signal,
      call.onPlaybackRequested, call.memorySubjectRequest),
  });
  try {
    await voice.startCommand("Recall rover name");
    await voice.startCommand("What time is it?");
    await voice.startCommand("What is its purpose?");
    const report = model.logs.find(args => args[0] === "[memory-retrieval]")?.[1] as { selectedCount: number };
    assert.equal(voice.conversations[0]?.memorySubjectRequest, null);
    assert.equal(report.selectedCount, 0);
  } finally { await voice.shutdown(); }
});

test("missing recall and listing clear a prior subject after successful speech", async () => {
  for (const action of ["missing", "list"]) {
    const voice = await voiceHarness({
      classify: async input => input === "memory action"
        ? { status: "MEMORY", command: action === "list"
          ? { action: "list" } : { action: "recall", key: "missing_fact" } }
        : { status: "NONE" },
      conversation: async call => completedTurn(call.input),
    });
    try {
      await voice.startCommand("Describe my rover");
      await voice.startCommand("memory action");
      await voice.startCommand("What about its purpose?");
      assert.equal(voice.conversations.at(-1)?.memorySubjectRequest, null, action);
    } finally { await voice.shutdown(); }
  }
});

test("failed recall speech cannot replace the prior subject", async () => {
  const voice = await voiceHarness({
    memoryFacts: [{ key: "boat_name", value: "Silver Reed" }],
    classify: async input => input === "Recall boat"
      ? { status: "MEMORY", command: { action: "recall", key: "boat_name" } }
      : { status: "NONE" },
    speak: async () => false,
    conversation: async call => completedTurn(call.input),
  });
  try {
    await voice.startCommand("Describe my rover");
    await voice.startCommand("Recall boat");
    await voice.startCommand("What about its purpose?");
    assert.equal(voice.conversations.at(-1)?.memorySubjectRequest, "Describe my rover");
  } finally { await voice.shutdown(); }
});

test("an unsuccessful conversation does not replace the prior subject", async () => {
  const voice = await voiceHarness({ conversation: async call =>
    call.input === "Describe my boat" ? null : completedTurn(call.input) });
  try {
    await voice.startCommand("Describe my rover");
    await voice.startCommand("Describe my boat");
    await voice.startCommand("What about its purpose?");
    assert.equal(voice.conversations.at(-1)?.memorySubjectRequest, "Describe my rover");
  } finally { await voice.shutdown(); }
});

test("subject anchors are bounded, retained for follow-ups, and replaced by new topics", () => {
  assert.equal(getNextMemorySubjectRequest("What about its name?", "Describe my rover"), "Describe my rover");
  assert.equal(getNextMemorySubjectRequest("What about its name?"), undefined);
  assert.equal(getNextMemorySubjectRequest("  Explain promises  ", "Describe my rover"), "Explain promises");
  assert.equal(getNextMemorySubjectRequest("  ", "Describe my rover"), undefined);
  assert.equal(getNextMemorySubjectRequest("x".repeat(600))?.length, 500);
});

test("new conversational topics replace the earlier subject", async () => {
  const voice = await voiceHarness({ conversation: async call => completedTurn(call.input) });
  try {
    await voice.startCommand("Describe my rover");
    await voice.startCommand("Describe my boat");
    await voice.startCommand("What about its purpose?");
    assert.equal(voice.conversations[2]?.memorySubjectRequest, "Describe my boat");
    await voice.startCommand("Explain promises");
    await voice.startCommand("Tell me more about it");
    assert.equal(voice.conversations[4]?.memorySubjectRequest, "Explain promises");
  } finally { await voice.shutdown(); }
});

test("local commands and history clearing explicitly clear the subject", async () => {
  for (const command of ["GET_TIME", "CLEAR_HISTORY"] as const) {
    const voice = await voiceHarness({
      classify: async input => input === "change topic"
        ? { status: "COMMAND", command } : { status: "NONE" },
      conversation: async call => completedTurn(call.input),
    });
    try {
      await voice.startCommand("Describe my rover");
      await voice.startCommand("change topic");
      await voice.startCommand("What about its purpose?");
      assert.equal(voice.conversations[1]?.memorySubjectRequest, null, command);
      if (command === "CLEAR_HISTORY") assert.equal(voice.conversations[1]?.history.length, 1);
    } finally { await voice.shutdown(); }
  }
});

test("a stale completed request cannot overwrite the replacement subject", async () => {
  const pending = deferred<ConversationTurn | null>();
  const voice = await voiceHarness({ conversation: async call =>
    call.input === "Describe my boat" ? pending.promise : completedTurn(call.input) });
  try {
    await voice.startCommand("Describe my rover");
    await voice.startCommand("Describe my boat");
    await voice.checkWake("Jarvis, Explain promises");
    await voice.finishCommand("Explain promises");
    pending.resolve(completedTurn("Describe my boat"));
    await flushVoiceTasks();
    await voice.startCommand("Tell me more about it");
    assert.equal(voice.conversations.at(-1)?.memorySubjectRequest, "Explain promises");
  } finally { pending.resolve(null); await voice.shutdown(); }
});

test("an explicit cleared subject does not fall back to old conversation history", async () => {
  const harness = requestHarness({ memoryDebug: "true",
    primary: async () => ({ status: "completed", output_text: "A simulated answer." }) });
  await harness.processMessage("What about its purpose?", [
    { role: "user", content: "Describe my rover" },
    { role: "assistant", content: "A simulated answer." },
  ], undefined, undefined, [
    { key: "rover_purpose", value: "inspecting plants" },
    { key: "boat_purpose", value: "surveying lakes" },
  ], undefined, undefined, null);
  const report = harness.logs.find(args => args[0] === "[memory-retrieval]")?.[1] as {
    decisions: { key: string; score: number; reason: string }[];
  };
  assert.equal(report.decisions.filter(item => item.reason === "selected").length, 0);
  assert.ok(report.decisions.every(item => item.reason === "unresolved_subject"));
  assert.ok(report.decisions.every(item => item.score === 1));
});

test("pronoun detection uses whole tokens", () => {
  assert.equal(hasMemoryPronounReference("What is its purpose?"), true);
  assert.equal(hasMemoryPronounReference("What color is it?"), true);
  assert.equal(hasMemoryPronounReference("Describe an item and a visitor"), false);
});

test("personal pronouns without a recognized subject do not inject saved names", () => {
  const facts = [
    { key: "test_rover_name", value: "Amber Kite" },
    { key: "test_boat_name", value: "Silver Reed" },
  ];
  for (const pronoun of ["he", "him", "his", "she", "her", "hers", "they", "them", "their", "theirs"]) {
    assert.equal(hasMemoryPronounReference(`What name belongs to ${pronoun}?`), true, pronoun);
    const result = retrieveMemoryContext(facts, `What name belongs to ${pronoun}?`);
    assert.deepEqual(result.selectedFacts, [], pronoun);
    assert.ok(result.decisions.every(item => item.reason === "unresolved_subject"), pronoun);
  }
  assert.deepEqual(retrieveMemoryContext(facts, "what is his name?").selectedFacts, []);
});

test("personal pronoun handling preserves explicit subjects and values", () => {
  const facts = [
    { key: "rover_name", value: "Amber Kite" },
    { key: "boat_name", value: "Silver Reed" },
  ];
  assert.deepEqual(retrieveMemoryContext(facts,
    "Describe my rover and explain his name").selectedFacts, [facts[0]]);
  assert.deepEqual(retrieveMemoryContext(facts,
    "Explain his name and quote Silver Reed").selectedFacts, [facts[1]]);
  for (const request of ["Explain inheritance", "Describe the theme", "Describe a shelter"]) {
    assert.equal(hasMemoryPronounReference(request), false, request);
  }
});

test("unresolved pronouns withhold attribute facts but preserve explicit references", () => {
  const facts = [
    { key: "rover_purpose", value: "inspecting greenhouse plants" },
    { key: "boat_purpose", value: "surveying shallow lakes" },
  ];
  const ambiguous = retrieveMemoryContext(facts, "What is its purpose?");
  assert.deepEqual(ambiguous.selectedFacts, []);
  assert.equal(ambiguous.decisions.length, facts.length);
  assert.ok(ambiguous.decisions.every(item => item.reason === "unresolved_subject"));
  assert.deepEqual(retrieveMemoryContext(facts, "Describe my rover and its purpose").selectedFacts, [facts[0]]);
  assert.deepEqual(retrieveMemoryContext(facts, "What about its purpose?", "Describe my rover").selectedFacts, [facts[0]]);
  assert.deepEqual(retrieveMemoryContext(facts,
    "Discuss its purpose and quote surveying shallow lakes").selectedFacts, [facts[1]]);
});

test("successive follow-ups retain the original memory subject", async () => {
  const facts = [
    { key: "test_rover_color", value: "blue" },
    { key: "test_rover_name", value: "Amber Kite" },
    { key: "test_rover_purpose", value: "inspecting greenhouse plants" },
    { key: "test_boat_name", value: "Silver Reed" },
    { key: "test_boat_purpose", value: "surveying shallow lakes" },
  ];
  const harness = requestHarness({
    memoryDebug: "true",
    primary: async () => ({ status: "completed", output_text: "A simulated answer." }),
  });
  const voice = await voiceHarness({
    memoryFacts: facts,
    conversation: async call => harness.processMessage(call.input, call.history,
      call.onSpeaking, () => !call.signal?.aborted, call.facts, call.signal,
      call.onPlaybackRequested, call.memorySubjectRequest),
  });
  try {
    for (const input of ["Describe my rover", "What color is it?", "What about its purpose?", "What about its name?"]) {
      await voice.startCommand(input);
      await flushVoiceTasks();
    }
  } finally { await voice.shutdown(); }
  const reports = harness.logs.filter(args => args[0] === "[memory-retrieval]")
    .map(args => args[1] as { decisions: { key: string; reason: string }[] });
  assert.equal(reports.length, 4);
  for (const [index, attribute] of [[2, "purpose"], [3, "name"]] as const) {
    const decisions = reports[index]!.decisions;
    assert.ok(decisions.some(item => item.key === `test_rover_${attribute}` && item.reason === "selected"));
    assert.ok(!decisions.some(item => item.key.startsWith("test_boat") && item.reason === "selected"),
      `Follow-up ${index} must preserve the rover subject`);
  }
});

test("successful recall establishes a subject without adding a conversational turn", async () => {
  const voice = await voiceHarness({
    memoryFacts: [{ key: "test_rover_color", value: "blue" }],
    classify: async input => input.includes("color")
      ? { status: "MEMORY", command: { action: "recall", key: "test_rover_color" } }
      : { status: "NONE" },
    conversation: async call => ({ userMessage: call.input, aiResponse: "A simulated answer.", completionTimestamp: new Date().toISOString() }),
  });
  try {
    await voice.startCommand("Tell me only my rover color");
    await voice.startCommand("What about its purpose?");
    assert.equal(voice.conversations[0]?.memorySubjectRequest, "test_rover_color");
    assert.ok(!voice.conversations[0]?.history.some(message => message.role === "user"));
    await voice.startCommand("What about its name?");
    assert.equal(voice.conversations[1]?.memorySubjectRequest, "test_rover_color");
  } finally { await voice.shutdown(); }
});
