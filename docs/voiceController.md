# JARVIS Voice Controller

**Source:** `src/voice/controller.ts`

## Overview

The voice controller manages JARVIS's voice interaction lifecycle, from receiving microphone audio to detecting the wake word, recording commands, and processing responses.

Its main responsibilities are:

- Receive continuous audio from the microphone.
- Detect speech using Voice Activity Detection (VAD).
- Recognize the "Jarvis" wake word using Whisper.
- Support barge-in by detecting the wake word and interrupting ongoing speech output.
- Preserve audio while asynchronous transcription is running.
- Record commands and determine when the user finishes speaking.
- Manage listening states, timeouts, and session resets.
- Coordinate native playback requests, completion events, and shutdown cleanup.
- Restore bounded conversation context and coordinate persistent-history saves and clearing.
- Execute explicit long-term memory commands through a separate validated fact store and update queue.
- Supply bounded relevant facts to conversational requests and coordinate OpenAI-first routing with local Ollama fallback.
- Cancel obsolete primary/fallback requests while retaining session guards and distinguishing cancellation from recoverable provider failures.
- Stream complete model sentences into ElevenLabs PCM playback, retain replay-safe local speech fallback, and measure first-speech latency.

---

## 1. Initialization and State

### Microphone Process

```ts
const VAD = await VADBuilder();
const vad = new VAD(VADMode.VERY_AGGRESSIVE, 16000);
const frameBuffer = new AudioFrameBuffer();

const microphoneSource =
  process.env.JARVIS_AUDIO_SOURCE === "sox" ? "sox" : "native";
const child = startMicrophone(microphoneSource);
```

VAD initializes before microphone startup so process handlers can be attached without an intervening asynchronous wait. Native capture is the default; `JARVIS_AUDIO_SOURCE=sox` selects the fallback. Both provide **16 kHz mono signed Int16 little-endian PCM** on stdout.

Starts the microphone as a **child process**, which continuously sends raw audio to Node.js through its standard output (`stdout`).

The microphone runs independently from the voice controller's asynchronous operations.

In native mode, `src/audio/microphone.ts` starts `swift native/audio/main.swift`. Swift captures 44.1 kHz Float32 audio through VoiceProcessingIO, moves samples through a preallocated ring buffer, and converts them outside the real-time callback. TypeScript continues to own VAD, wake-word detection, commands, and conversation state.

Wait for **“Voice processing enabled…”** before speaking. The initial “Initializing J.A.R.V.I.S...” message does not mean capture is ready. Run from the project root so relative source, model, and worker paths resolve correctly.

### Native Playback Configuration

```ts
configureNativePlayback(
  microphoneSource === "native"
    ? { play: playNativeAudio, stop: stopNativeAudio, stream: playNativeStream }
    : null,
);
```

The speech layer receives playback functions from the controller instead of managing the Swift child process directly. Native conversations use `stream` for incoming ElevenLabs V4 PCM; local-command replies and file-based fallback use `play` for completed WAV files. Swift converts both paths to 44.1 kHz mono Float32 and plays them through the same VoiceProcessingIO unit that captures the microphone, providing a playback reference for echo processing. File loading, PCM decoding, and resampling remain outside the speaker callback.

Selecting SoX also selects the existing `afplay` playback path. It is a manual fallback, not an automatic restart or failover after native-process failure:

```sh
JARVIS_AUDIO_SOURCE=sox npx tsx src/main.ts
```

### Native Process Communication

| Stream | Contents                                                   |
| ------ | ---------------------------------------------------------- |
| stdin  | Newline-delimited JSON playback commands from TypeScript   |
| stdout | Raw microphone PCM only                                    |
| stderr | Diagnostic text and newline-delimited JSON playback events |

Commands use IDs to associate each response with its waiting playback request:

```json
{"type":"play","id":1,"path":"/absolute/path/to/speech.wav"}
{"type":"stop","id":1}
{"type":"streamStart","id":2,"sampleRate":24000}
{"type":"streamChunk","id":2,"pcmBase64":"AQACAA=="}
{"type":"streamEnd","id":2}
```

Swift responds with `playbackFinished`, `playbackStopped`, or `playbackError`. Each event contains a positive safe-integer request ID; errors also include a `message`. Streaming additionally reports `streamReady` with `maxChunkBytes: 4096`, and `streamChunkAccepted`. These acknowledge readiness or buffering, not finished playback.

The controller uses `createInterface()` from `node:readline` because a pipe chunk may contain part of a line or several lines. Each line is parsed as JSON and checked with `isNativePlaybackEvent()`; ordinary diagnostics are displayed unchanged.

`waitForNativePlayback()` registers a Promise in `pendingNativePlayback` **before** either playback path sends its start command. A finished or stopped event resolves that Promise; an error event rejects it. Both paths remove the request and clear its timers. Writing a command to stdin only confirms transmission, not playback completion. File playback waits for completion before deleting the current temporary WAV; generation can prepare one subsequent chunk during playback.

`playNativeStream()` waits for readiness, splits incoming bytes through `chunkPCMStream()`, sends one packet at a time, and waits for each acceptance. Packets contain at most 4096 bytes and complete two-byte Int16 samples; arbitrary network boundaries are joined without losing bytes, and an odd final remainder is rejected. Base64 commands fit the receiver's 8192-byte line limit. `streamEnd` has no separate acknowledgment: the sender waits for `playbackFinished` after the audio drains.

`createStreamAcknowledgmentTracker()` registers before sending, rejects duplicate concurrent waits for the same ID, and applies a five-second acknowledgment timeout. Terminal events also reject an outstanding acknowledgment wait, while still settling overall playback. Process/pipe failure rejects all outstanding waits. Aborting a stream requests STOP through a shared promise; cleanup waits up to two seconds for sending and completion before terminating an unresponsive helper.

Swift keeps one persistent 24-to-44.1 kHz converter per playback stream and a producer/consumer circular playback buffer. An empty open stream outputs silence rather than reporting completion. If the ring is full, the receiver retains one converted packet and delays its acceptance while continuing to poll for STOP. Input end flushes the converter and marks the stream ended only after the final samples are queued. The audio callback finishes after that flag is visible and the buffer has drained.

### Conversation History

```ts
type Message = {
  role: "user" | "assistant" | "system";
  content: string;
};

const conversationHistory: Message[] = [
  { role: "system", content: systemPrompt },
];
```

Stores messages used by JARVIS's conversational AI. The startup code then appends the user and assistant messages from each turn selected by `selectRecentTurns(savedHistory.turns)`.

Each message contains:

- `role`: Who the message belongs to.
- `content`: The message text.

The history initially contains the current system prompt, followed by selected completed exchanges from earlier sessions. The controller passes it to `processMessage()` for conversational requests, but not to `executeLocalCommand()`.

### Persistent History and Model Context

`src/conversation/history.ts` defines a version-1 JSON document containing a `turns` array. Each turn contains string fields `userMessage`, `aiResponse`, and `completionTimestamp`; the timestamp must parse as a valid date. New turns use ISO timestamps. The system prompt is not persisted.

The controller loads `data/conversation-history.json` before VAD initialization and microphone startup. The loader returns empty version-1 history only for a missing file (`ENOENT`). Other read errors, malformed JSON, unsupported versions, and invalid turns propagate. The controller reports those failures, retains empty session history, and disables persistence for that session rather than overwriting the rejected file.

Two arrays serve different purposes:

| Value                 | Purpose                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `savedHistory.turns`  | Full archive of completed exchanges loaded or collected this session                       |
| `conversationHistory` | Current system prompt plus bounded recent messages supplied to the conversational provider |

`MAX_CONTEXT_TURNS` is **10**, and `MAX_CONTEXT_CHARACTERS` is **6,000**. Startup selection copies the newest ten turns and removes complete oldest turns until their combined user/assistant text fits the size budget. After each completed response, `processMessage()` applies the equivalent limits to the running message array while preserving the system message at index 0. A single oversized pair is omitted from future model context but remains available for persistence.

The size calculation uses JavaScript string `.length` (UTF-16 code units), not model tokens. The system prompt, message metadata, and current user request are outside the historical-text budget. The full archive is not truncated by model-context selection.

### Recording Completed Exchanges

`kokoroSpeech()` and `speak()` return a completion boolean. Expected interruption or unavailable speech returns `false`; unexpected failures still propagate, and successful `say` fallback returns `true`.

`processMessage()` waits for speech and checks the controller's session-validity callback before appending the user/assistant pair. It returns a `ConversationTurn` for a completed, current-session exchange, or `null` for a rejected, interrupted, or obsolete response. The controller appends non-null turns to `savedHistory.turns` and awaits `queueHistorySave()`.

Local-command responses, memory-command responses, and history-clear confirmations are not persisted as conversational turns. Conversation history does not automatically extract permanent facts or perform semantic retrieval over older exchanges.

### Save Queue and Session-Only Mode

`queueHistorySave()` copies the current turns array into a snapshot, then chains its save onto `historySaveQueue`. It checks `canPersistHistory` both when scheduling and when the queued operation starts. A save failure logs a warning, disables persistence, and is handled inside the callback so the queue does not remain rejected. Already queued operations then skip disk access.

The storage helper creates the parent directory, writes JSON to a unique temporary file in that directory, and renames the completed file over the destination. If writing or renaming fails, it attempts to remove the temporary file and rethrows the original save error. This is atomic replacement, not a power-loss durability guarantee or a lock between independent JARVIS processes.

Persistence defaults to enabled. Setting `JARVIS_HISTORY_ENABLED=false` skips loading and disables saving, including disk writes requested by the clear helper. The session still remembers completed exchanges in memory within the context limits. Start that mode from the project root:

```sh
JARVIS_HISTORY_ENABLED=false npx tsx src/main.ts
```

### Clearing History

`CLEAR_HISTORY` is an allowlisted command handled by the controller, which owns the history arrays and save queue. The classifier prompt requires an explicit affirmative request targeting conversation/chat history; negated, hypothetical, vague, and unrelated requests are instructed to return `NONE`.

The two helpers have different responsibilities:

- `resetConversationHistory()` empties in-memory saved turns, removes model messages after the system prompt, and sets `lastCommand` to `null`. It does not immediately write a file; a later save would reflect that reset.
- `clearConversationHistory()` waits for older queued saves, performs the memory reset, and awaits a save of empty history. It returns whether persistence remains available, allowing the spoken response to distinguish confirmed saved clearing from session-only clearing.

The command branch preserves `lastCommand` as `null` after clearing. In disabled or failed-persistence mode, saved history remains untouched by this operation. Independently created backup files are not cleared.

### Explicit Long-Term Fact Store

Milestone 11 adds a separate store in `data/memory.json`. It is independent of `savedHistory`, `conversationHistory`, and `JARVIS_HISTORY_ENABLED`. Clearing conversation history preserves facts; forgetting a fact does not erase any mentions in conversation history or backup files. The memory path is under the existing Git-ignored `data/` directory.

The file format is:

```json
{
  "version": 1,
  "facts": [{ "key": "favorite color", "value": "blue" }]
}
```

This is an example, not a statement about the user's actual preferences. Fact keys and values must be nonempty strings after trimming. Keys are compared after trimming and lowercasing. `isMemoryFile()` rejects duplicate normalized keys; `upsertMemoryFact()` replaces a matching fact or appends a new one without mutating the original array. Values retain their capitalization. Normalization alone does not equate synonyms or British/American spelling variants.

`loadMemoryFile()` reads before VAD/microphone initialization. Missing files produce empty version-1 memory. Other read failures, malformed JSON, unsupported versions, or invalid facts propagate to the controller, which warns and sets `canPersistMemory` to `false`. A rejected file is not overwritten by later remember/forget requests. The active store starts empty if loading fails, so recall/list cannot inspect facts in the rejected file.

### Memory Update Queue

`MemoryUpdate` describes a callback from a facts array to its replacement array. `queueMemoryUpdate()` invokes that callback inside a serialized Promise chain, so it sees the latest committed facts rather than an earlier snapshot. The supplied operations return new arrays instead of modifying active facts in place.

`persistMemoryUpdate()` creates a version-1 candidate and awaits `saveMemoryFile()` before assigning it to `savedMemory`. Saving validates first, creates the destination directory as needed, writes a unique temporary file beside the destination, and renames it into place. Cleanup attempts preserve the original write/rename error.

The queue reports a boolean result. Invalid update input is caught as `false` while leaving later valid updates possible. A disk-save failure preserves active facts, disables persistence for the session, and also returns `false`. A successful result means saving finished and active memory was updated; same-directory replacement is still not a power-loss durability guarantee or a cross-process lock.

### Memory Commands and Classification

`MemoryCommand` is a discriminated union:

| Action     | Required data                     | Controller behavior                                                                                    |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `remember` | `fact` containing a key and value | Queue an insert/update and acknowledge only after save success                                         |
| `recall`   | Nonempty `key`                    | Wait for updates, then return a matching active value or a not-found response                          |
| `forget`   | Nonempty `key`                    | Check existence and remove the target inside the update callback; report failure, removal, or no match |
| `list`     | None                              | Wait for updates, then report all active facts or empty memory                                         |

The classifier accepts local identifiers, `NONE`, or memory-command JSON from an OpenAI Responses API request, with Ollama fallback for supported temporary failures. JSON is parsed as `unknown`, validated with `isMemoryCommand()`, and returned as `{ status: "MEMORY", command }`. Output is plain text checked at runtime, not API-enforced structured output. Known memory keys are included as data to help the model map wording to existing fact names. Memory values are not supplied to that classifier.

Code-level routing supplements the prompt:

- Complete review phrases route immediately to `list`: “What do you remember about me?”, “What have you saved about me?”, “List my saved facts”, and “Show my saved facts”. Matching trims/lowercases input and removes trailing sentence punctuation.
- A model-selected `remember` action requires a prefix of `remember`, `save`, `store`, or `update`, optionally preceded by `please`. Ordinary statements do not pass this check.
- A model-selected `forget` action requires `forget` or `please forget` at the beginning of the input.
- When the model returns `NONE`, `extractMemoryRecallKey()` supports “What is my…” and “What's my…” questions by extracting the literal normalized suffix as a recall key. The handler decides whether the value exists, even when memory is empty. Recognized local identifiers keep their existing route.

These are limited phrase/structure checks. Model-based extraction and key matching remain fallible, and unsupported polite wording may be rejected. The literal recall fallback does not perform semantic retrieval or synonym resolution. Payload validation verifies shape, not that a model's chosen key/value perfectly represents every utterance.

The controller waits for pending memory updates before classifying with the current keys. Its `MEMORY` branch calls `executeMemoryCommand()`, checks session validity before speaking the result, and clears previous-local-command context. A requested update may already have been saved when its spoken confirmation is interrupted; the session guard suppresses obsolete speech rather than undoing committed memory.

`executeMemoryCommand()` returns text without directly invoking TTS. Recall and list are read-only. The controller speaks the text, and memory exchanges bypass conversational-history saving. Milestone 12 separately adds selected facts to general `processMessage()` requests as described below.

### Request-Specific Memory Context

For a conversational (`NONE`) result, the controller passes a copied facts array as the fifth argument to `processMessage()`. That function filters `conversationHistory` for user messages and uses `.at(-1)` to obtain the latest completed conversational user message. Its content is the optional third argument to `buildMemoryContext()` in `src/memory/context.ts`. Selection does not modify the active store.

The selector:

1. Lowercases and splits keys and requests into ASCII word tokens, normalizing `colour` to `color` and `favourite` to `favorite`. Distinct key tokens are counted once and common key words are ignored. Fact values do not affect matching; stored keys remain unchanged.
2. Handles normalized `learning_preference` separately: score 1 for current requests containing the complete words `explain` or `teach`, or consecutive phrases `help me understand` or `walk me through`; otherwise score 0. Previous teaching cues are not inherited.
3. For ordinary facts, obtains retrieval text using `buildMemoryRetrievalText()`. Recognized follow-up prefixes (`what color is it`, `what about its`, `how about its`, `tell me more about it`) append at most the first **500 characters** of the previous user request, if nonblank. Other inputs use only the current request. Prefixes match normalized complete words; this is not general pronoun resolution.
4. Uses `scoreMemoryFact()` to calculate `currentMatches + contextOnlyMatches / (contextOnlyMatches + 1)`. A key token matching the current request is not counted again as context. The inherited fraction stays below 1, so a fact answering the current question outranks facts matching only the previous subject. Scores are temporary, not persisted.
5. Excludes score-zero facts and sorts positive scores descending. Ties preserve stored order. It then walks all ranked candidates, selecting at most **10** facts while `JSON.stringify(selectedFacts).length` stays at most **2,000**. Oversized candidates are skipped, not allowed to block later smaller facts. JSON escaping and punctuation count; the wrapper and other messages do not. This is greedy packing, not an optimization for maximum information.

For example, with current request “What color is it?” and previous request “Describe my test rover”, `rover_color` scores 1.5 while `test_rover` scores about 0.67. The current answer can no longer lose its slot merely because ten earlier facts match the old subject. The original user input remains separate and unchanged; combined text is for retrieval only.

An empty selection produces no memory message. Otherwise, the request message order is: current system prompt and recent conversation, a user-role message wrapping the selected JSON as untrusted reference data, and the actual current user request. The wrapper explicitly forbids carrying out instructions within keys or values. Fact values are not promoted into system instructions.

Only the real user input and completed assistant response enter `conversationHistory`; the memory wrapper is request-only. New requests build fresh snapshots, so committed updates and forgetting affect subsequent selection. This does not remove earlier fact mentions from completed conversation history. History-disabled restarts isolate current memory during tests.

The system prompt directs the model to use current saved facts over stale conversational references and to honor current requests over stored preferences. Learning preferences should guide teaching without leaking into unrelated creative tasks. These are model instructions, not deterministic output enforcement. Lexical matching can miss synonyms, implicit teaching requests, and unsupported follow-ups; broad shared words can select unrelated facts. Only the previous completed conversational user message supplies retrieval context, so a subject is not tracked across repeated pronoun-only turns. Commands and interrupted exchanges do not enter that history. Truncation can also omit a subject beyond the first 500 characters. There is no vector search or automatic fact extraction.

### OpenAI Primary and Ollama Fallback

`src/main.ts` loads configuration using Node's `loadEnvFile` before starting the controller. Configure `OPENAI_API_KEY` privately and run from the project root. Credential values must not appear in source, diagnostics, or version control.

When model classification is needed, classification and conversation use `gpt-6.1-terra` through the OpenAI Responses API with `store: false` and `reasoning.effort: "low"`. Milestone 17 adds exact local-command shortcuts after the cancellation guard; Milestone 18 adds eligible conversational shortcuts, and Milestone 19 extends them to selected general-question openings, as documented below. Model classification sends its prompt, current input, known fact keys, and limited previous-command context. Conversation sends the bounded message sequence described above and requests streamed output. Whisper transcription, fallback Kokoro synthesis, native audio, and history/fact files remain local; selected context is sent to OpenAI and primary speech text is sent to ElevenLabs. `store: false` is not an offline or blanket zero-retention guarantee.

Each client has a **30,000 ms timeout** and **`maxRetries: 0`**. The provider-selection catch permits fallback only for SDK connection errors (including timeouts), HTTP **429**, or HTTP **5xx**, before playback starts. Other errors produce fixed diagnostics. Classification requires a completed response before routing. Conversation can begin speaking complete sentences before generation finishes, but requires an explicit `response.completed` event with completed status before saving a turn. Failed/incomplete events, explicit error events, and unconfirmed stream termination fail the turn; an unfinished final sentence is not flushed. Whitespace-only conversational output is rejected. After partial playback, the answer is not restarted through Ollama.

`readResponseDeltas()` accepts only output-text deltas and accumulates the exact final answer in per-request state. `streamSpeechSentences()` separates complete sentences, flushing a final fragment only on normal confirmed stream completion. `onSpeaking` runs once for the first sentence; speech success, confirmed completion, caller cancellation, and session ownership are all checked before history is updated. A nested `finally` aborts the SDK stream controller when the speech attempt exits, including early failure, without aborting the caller's shared signal.

Local fallback uses `qwen3:1.7b` at `http://localhost:11434`: classification POSTs to `/api/generate`, while conversation POSTs to `/api/chat` with the same request messages and temperature zero. Both create `AbortSignal.timeout(30000)` and combine it with the optional caller signal using `AbortSignal.any`; without a caller signal, only the timeout is used. Conversation checks the HTTP result and `data?.message?.content` before using text. Classification retains its allowlist, memory validators, and explicit-intent guards regardless of provider. A failed classifier returns `ERROR`; intentional cancellation instead returns `CANCELLED`. Neither result executes a command.

Fallback warnings distinguish the two stages:

- Classification: `OpenAI classification is temporarily unavailable. Using local Ollama fallback.`
- Conversation: `OpenAI is temporarily unavailable. Using local Ollama fallback.`

Ollama can be stopped during successful primary requests. It must be available for fallback. A classification fallback does not imply conversation fallback, and there is no offline-only provider switch. Authentication or client-configuration failures are not hidden by local fallback.

The controller checks its session after classification and exits on `CANCELLED`. Conversation skips starting fallback if its session is obsolete or its caller signal is aborted. Milestone 14 adds active request cancellation alongside the existing session guards, as described below. Classification and conversation, and each stage's primary/fallback attempts, have separate timeouts rather than one end-to-end deadline. The local model's learning-preference adherence remains weaker than the tested primary model.

### Per-Command Cancellation and Ownership

The controller holds `activeRequestController: AbortController | null`. `processCommand()` aborts any previous controller, creates a local `requestController`, assigns it as active, and passes its signal to `classifyIntent()` (fourth argument) and `processMessage()` (sixth argument). Both parameters are optional for callers without cancellation. OpenAI receives the signal in the second, request-options argument to `responses.create`, not in the model input.

`abortActiveRequest()` aborts and clears the active reference. It runs immediately after session invalidation during speech barge-in, `resetListeningSession()`, and shutdown. Playback still stops separately through `stopKokoroPlayback()`. A command's `finally` clears the shared reference only if `activeRequestController === requestController`; an older command cannot clear a newer controller. Temporary-file cleanup still runs, and the existing session/shutdown checks prevent stale cleanup from resetting a newer listening session.

Intentional cancellation is identified by the caller's `signal?.aborted`, not merely an error name. An SDK timeout with a live caller signal can still trigger fallback. A local timeout with a live caller signal remains a real error: classification returns `ERROR`, while conversation throws the fixed message `Local conversation fallback failed or timed out.` The controller can speak recovery feedback for genuine failures but suppresses it when shutdown, session invalidation, or this command's aborted signal makes the error obsolete.

Both functions reject already-cancelled work before constructing clients; classification checks before its explicit-list shortcut. Classifier catches return `CANCELLED` before logging or fallback. Additional checks after local fetch and JSON parsing prevent a late HTTP failure or malformed payload from being reported as `ERROR` after cancellation. A final check precedes routing. Conversation catches return `null` for caller cancellation, including during fallback/body reading. It checks again before output validation/speech and after speech before committing history. Cancelled late results do not become spoken answers or saved exchanges. The empty-response guard remains outside both provider branches.

Milestone 15 extends wake-word monitoring into `PROCESSING`, allowing stop/replacement recognition while awaiting model output. It does not cancel transcription, undo already-executed OS actions or committed memory changes, or guarantee remote server computation stops after the local HTTP request is aborted.

### Listening States

```ts
let state: ListeningState = "IDLE";
```

| State        | Responsibility                                                              |
| ------------ | --------------------------------------------------------------------------- |
| `IDLE`       | Wait for the wake word                                                      |
| `LISTENING`  | Record the user's command                                                   |
| `PROCESSING` | Transcribe, classify, and execute the request                               |
| `SPEAKING`   | Deliver JARVIS's response (wake-word detection remains active for barge-in) |

Typical interaction:

`IDLE → LISTENING → PROCESSING → SPEAKING → IDLE`

**Barge-in interaction:**

`SPEAKING → (Wake Word Detected) → LISTENING`

The controller uses these states to determine how incoming microphone audio should be handled. Wake-word audio and VAD monitoring remain active during both `PROCESSING` and `SPEAKING`; command recording still appends microphone chunks only during `LISTENING`. A recognized wake word can transition either interruptible state back to `LISTENING` after invalidating the old command.

---

## 2. Audio Buffers and Byte Limits

### The Three Audio Buffers

```ts
const buffers = createAudioBuffers();
```

| Buffer    | Purpose                                                          |
| --------- | ---------------------------------------------------------------- |
| `wake`    | Holds recent audio for wake-word recognition                     |
| `pending` | Preserves audio received while Whisper transcribes the wake word |
| `command` | Collects audio used for final command transcription              |

**Important:** During wake-word transcription, the same incoming audio can be stored in both `wake` and `pending`.

### Buffer Size Calculations

JARVIS records audio using:

- Sample rate: 16,000 samples/second
- Sample size: 16 bits (2 bytes)
- Channels: 1 (mono)

Therefore:

`16,000 × 2 = 32,000 bytes/second`

**Wake buffer:**

```ts
const MAX_BUFFER_BYTES = 16000 * 2 * 3;
```

Maximum target: **96,000 bytes ≈ 3 seconds**

**Pending buffer:**

```ts
const MAX_PENDING_BYTES = 16000 * 2 * 5;
```

Maximum target: **160,000 bytes ≈ 5 seconds**

The controller uses `push()` to add incoming chunks and `shift()` to discard the oldest chunks when a rolling buffer exceeds its limit.

### Byte Counters

```ts
let totalBytes = 0;
let pendingBytes = 0;
let commandBytes = 0;
```

- `totalBytes`: Tracks the wake buffer's size.
- `pendingBytes`: Tracks the pending buffer's size.
- `commandBytes`: Tracks collected command audio.

These counters represent bytes, not the number of audio chunks.

---

## 3. Timeouts and Session Tracking

### Listening Timeouts

```ts
const MAX_LISTENING_MS = 10000;
const FIRST_COMMAND_TIMEOUT_MS = 4000;
```

| Timeout               | Duration   | Purpose                                            |
| --------------------- | ---------- | -------------------------------------------------- |
| Maximum listening     | 10 seconds | Prevents excessively long command recording        |
| First-command timeout | 4 seconds  | Returns to IDLE when no command speech is detected |

```ts
let listeningStart: number | null = null;
```

**Important:** `listeningStart` is initially set when JARVIS enters `LISTENING`. However, if the wake-word snapshot did not already contain the user's command (`!vadVoiceDetected`), `listeningStart` is re-assigned to `Date.now()` the moment command speech is first detected by VAD.

Consequently:

- The **first-command timeout** (4 seconds) measures elapsed time from entering `LISTENING` while waiting for the user to begin speaking.
- The **maximum listening timeout** (10 seconds) measures elapsed time from when command speech begins (or from `LISTENING` entry if the wake snapshot already contained command audio), ensuring the user has the full 10-second duration to speak their request.

### Processing Flags

```ts
let silenceHandled = false;
let isTranscribing = false;
```

- `silenceHandled`: Prevents repeated command-processing triggers after a silence threshold.
- `isTranscribing`: Prevents overlapping wake-word transcription attempts.

### Speech Cooldown

```ts
const SPEECH_COOLDOWN_MS = 1000;
let cooldownUntil = 0;
```

After a listening session resets, the controller temporarily ignores microphone audio for approximately one second.

This helps prevent JARVIS from detecting the end of its own spoken response.

### Session Identification

```ts
let sessionId = 0;
```

`sessionId` identifies the current listening session.

When a session resets, playback is interrupted via barge-in (`state === "SPEAKING"`), or the controller shuts down, `sessionId` increments:

- An asynchronous wake-word transcription compares its captured `checkSessionId` against `sessionId` to avoid applying outdated detections.
- An in-flight command execution checks `commandSessionId === sessionId` before running error-handling speech or session cleanup, ensuring a superseded session never overwrites an active interruption.

### Native Playback Timeout

Native playback has a separate **120,000 ms** timeout. When it expires, the request stays registered while the controller sends STOP for that ID. Swift's completion/stop response then settles the request as a timeout error, allowing the speech wrapper's existing failure handling to run.

If STOP is not acknowledged within **2,000 ms**, or sending that timeout STOP fails, the controller sends `SIGKILL` to the helper. Process-close cleanup rejects pending requests and shuts down the controller. Restart JARVIS after that failure; native capture is not automatically recreated.

`playNativeAudio()` rejects requests when shutting down or when the child/command pipe is unavailable. `stopNativeAudio()` skips writes to an unavailable process, avoiding a redundant STOP after the helper has already exited.

### Session Reset (`resetListeningSession`)

```ts
const resetListeningSession = (): void => {
  sessionId++;
  abortActiveRequest();
  resetAudioBuffers(buffers);
  commandBytes = 0;
  totalBytes = 0;
  pendingBytes = 0;
  silenceHandled = false;
  listeningStart = null;
  state = "IDLE";
  cooldownUntil = Date.now() + SPEECH_COOLDOWN_MS;
  vadSilentFrames = 0;
  vadVoiceDetected = false;
  idleSpeechDetected = false;
};
```

Centralizes cleanup across timeouts and completed command executions. It increments `sessionId`, aborts/clears any active request controller, empties rolling audio buffers, resets byte counters and VAD flags, transitions the state back to `IDLE`, and activates the speech cooldown.

---

## 4. Voice Activity Detection (VAD)

### Initialization

```ts
const VAD = await VADBuilder();
const vad = new VAD(VADMode.VERY_AGGRESSIVE, 16000);
const frameBuffer = new AudioFrameBuffer();
```

**VAD detects whether audio contains speech or silence without converting speech into text.**

- `VADBuilder()`: Initializes the VAD implementation.
- `VERY_AGGRESSIVE`: Uses a strict speech-detection mode.
- `16000`: Configures VAD for 16 kHz audio.
- `AudioFrameBuffer`: Organizes microphone chunks into fixed-sized frames.

The current `src/audio/frameBuffer.ts` produces **30 ms frames**: 480 samples, or 960 bytes, at 16 kHz Int16 mono. VAD initialization happens before microphone startup; the code above describes that same initialization, not a second instance.

### VAD Tracking Variables

```ts
let vadSilentFrames = 0;
let vadVoiceDetected = false;
const VAD_SILENCE_FRAMES = 30;
let idleSpeechDetected = false;
```

| Variable             | Purpose                                           |
| -------------------- | ------------------------------------------------- |
| `vadSilentFrames`    | Counts consecutive silent frames                  |
| `vadVoiceDetected`   | Indicates command speech was detected or inferred |
| `VAD_SILENCE_FRAMES` | Sets the silence threshold to 30 frames           |
| `idleSpeechDetected` | Indicates speech occurred while IDLE or SPEAKING  |

When VAD detects voice during `LISTENING`, the silence counter resets to zero.

When VAD detects silence, the counter increases.

With the current 30 ms frames, 30 consecutive silent frames represent approximately **900 ms** of audio. Milestone 16 reduced the previous 50-frame (1.5-second) threshold. A shorter threshold reduces the wait after a finished request, but also leaves less room for pauses within a command.

---

## 5. Microphone Data Event

### Receiving Audio Chunks

```ts
child.stdout.on("data", (chunk: Buffer) => {
  // Process incoming audio.
});
```

This event handler executes whenever the microphone child process provides another chunk of audio.

A `Buffer` contains raw bytes representing audio samples.

**Audio chunks are not words or sentences.** They are simply pieces of the continuous audio stream, and their sizes can vary.

### When Audio Is Ignored

```ts
if (isShuttingDown || Date.now() < cooldownUntil) return;
```

The handler returns early when:

- JARVIS is shutting down.
- The speech cooldown is active.

**Note:** Audio is not discarded merely because JARVIS is processing or speaking. Bounded wake/pending buffers and VAD continue to support interruption, while the active command buffer is written only during `LISTENING`.

### Wake-Word Detection State (`canDetectWakeWord`)

```ts
const canDetectWakeWord = (): boolean => {
  return state === "IDLE" || state === "PROCESSING" || state === "SPEAKING";
};
```

Encapsulates wake-word monitoring while idle, processing a request, or speaking. `isTranscribing` prevents overlapping wake checks; VAD speech detection gates snapshot transcription.

### Buffering During Wake-Word Transcription

```ts
if (isTranscribing && canDetectWakeWord()) {
  buffers.pending.push(chunk);
  pendingBytes += chunk.length;
}
```

While Whisper checks for the wake word, the microphone continues recording.

The `pending` buffer stores newly arriving audio so commands spoken during transcription aren't lost (both while `IDLE` or `SPEAKING`).

### Maintaining the Wake Buffer

```ts
if (canDetectWakeWord()) {
  buffers.wake.push(chunk);
  totalBytes += chunk.length;
}
```

The wake buffer continually stores recent microphone audio whenever JARVIS is ready to detect the wake word (`IDLE` or `SPEAKING`).

When it exceeds its byte limit, the oldest chunks are removed.

**Key distinction:** The wake and pending conditions are independent `if` statements, so both can execute for the same audio chunk.

### Recording Command Audio

```ts
if (state === "LISTENING") {
  buffers.command.push(chunk);
  commandBytes += chunk.length;
}
```

Once JARVIS enters `LISTENING`, incoming audio is added to the command buffer.

The final command buffer can contain:

1. The original wake-word audio snapshot.
2. Audio preserved while Whisper was transcribing.
3. Audio recorded after entering `LISTENING`.

---

## 6. Audio Frames and VAD Processing

### Converting Chunks Into Frames

```ts
const frames = frameBuffer.addChunk(chunk);
```

Microphone chunks can have arbitrary sizes, but VAD expects valid fixed-sized frames.

`AudioFrameBuffer` collects and reorganizes incoming bytes into complete frames.

### Converting PCM Bytes Into Samples

```ts
const samples = Int16Array.from({ length: frame.length / 2 }, (_, i) =>
  frame.readInt16LE(i * 2),
);
```

Each PCM sample occupies two bytes.

`readInt16LE()` reads each pair as a signed 16-bit integer using little-endian byte order.

For example, a 960-byte frame contains 480 audio samples.

### Detecting Speech or Silence

```ts
const result = vad.processFrame(samples);
```

VAD analyzes the audio frame and returns a detection result.

**While IDLE or SPEAKING (`canDetectWakeWord()`):**

If VAD detects voice, `idleSpeechDetected` becomes `true`, allowing a subsequent wake-word check to invoke Whisper (enabling wake-word recognition both in standby and during active speech).

**While LISTENING:**

- `VOICE`:
  - If `!vadVoiceDetected`, reset `listeningStart = Date.now()` so the listening timer measures from speech onset.
  - Reset `vadSilentFrames = 0`.
  - Set `vadVoiceDetected = true`.
- `SILENCE`: Increment `vadSilentFrames`.

This allows the controller to determine when the user has likely finished speaking.

---

## 7. Silence Detection and Timeouts

### Silence Threshold

```ts
const vadSilenceElapsed =
  state === "LISTENING" &&
  vadVoiceDetected &&
  vadSilentFrames >= VAD_SILENCE_FRAMES;
```

Command processing can be triggered by silence only when:

1. JARVIS is listening.
2. Command speech has been detected or inferred.
3. At least 30 consecutive silent frames have been counted (900 ms at 30 ms per frame).

The speech requirement prevents silence alone from triggering command processing.

### Maximum Listening Duration

```ts
const maxListeningElapsed =
  listeningStart !== null && Date.now() - listeningStart >= MAX_LISTENING_MS;
```

Checks whether 10 seconds have elapsed since command speech started (or since entering `LISTENING` if the command was part of the wake snapshot).

This provides a safety fallback to stop recording when the silence threshold isn't reached (e.g., continuous background noise or talking).

### First-Command Timeout

```ts
const firstCommandTimeoutElapsed =
  state === "LISTENING" &&
  !vadVoiceDetected &&
  listeningStart !== null &&
  Date.now() - listeningStart >= FIRST_COMMAND_TIMEOUT_MS;
```

If no command speech is detected within four seconds of entering `LISTENING`, the controller calls `resetListeningSession()` and resets to `IDLE`.

Once `vadVoiceDetected` becomes `true`, this timeout no longer applies.

### Triggering Command Processing

```ts
if (
  !silenceHandled &&
  (vadSilenceElapsed || maxListeningElapsed) &&
  state === "LISTENING"
) {
  silenceHandled = true;
  buffers.wake.length = 0;
  buffers.pending.length = 0;
  totalBytes = 0;
  pendingBytes = 0;
  idleSpeechDetected = false;
  state = "PROCESSING";

  processCommand().catch((error) =>
    console.error("Command processing failed:", error),
  );
}
```

JARVIS processes a command when either:

- Enough consecutive silence has been detected, or
- The maximum listening duration has elapsed.

Before starting `processCommand()`, it marks the silence event as handled, clears wake/pending audio and their counters, clears the wake-speech flag, and switches to `PROCESSING`. The command buffer is preserved for transcription. New processing-time audio starts a fresh wake window instead of replaying the original request as an interruption.

This prevents subsequent microphone events from repeatedly starting the same command.

---

## 8. Speech Barge-In and Playback Interruption

### Overview

Wake-word interruption is supported while waiting on command processing (`PROCESSING`) and while speaking (`SPEAKING`). Recognition invalidates the old session, aborts its active requests, stops any Kokoro playback, and transitions to replacement-command recording (`LISTENING`). Detection is not instantaneous: wake-word checks run approximately every second and require Whisper transcription.

“Jarvis, stop” follows that transition, then the normalized `stop` command returns without classification or response generation. Command-end detection and transcription still run before it returns to readiness. A replacement such as “Jarvis, what time is it?” is processed as a new command. Neither route undoes an OS action or memory write that already completed.

### Interruption Trigger

```ts
// Captured before awaiting wake-snapshot transcription:
const checkSessionId = sessionId;
const checkState = state;

// After transcription:
if (
  containsWakeWord(transcription, checkState === "SPEAKING") &&
  canDetectWakeWord() &&
  !isShuttingDown &&
  checkSessionId === sessionId
) {
  if (state === "PROCESSING" || state === "SPEAKING") {
    sessionId++;
    abortActiveRequest();
    stopKokoroPlayback();
    buffers.command.length = 0;
    commandBytes = 0;
  }

  buffers.command.push(pcmBuffer);
  buffers.command.push(...buffers.pending);
  commandBytes = Buffer.concat(buffers.command).length;
  buffers.wake.length = 0;
  totalBytes = 0;

  state = "LISTENING";
  listeningStart = Date.now();
  // ...
```

When the wake word is confirmed while processing or speaking:

1. **`sessionId++` and `abortActiveRequest()`**: Invalidate the prior session and cancel its active provider requests; stale asynchronous results remain guarded by session checks.
2. **`stopKokoroPlayback()`**: Retains its historical name but stops the shared speech session for both providers. It increments `speechSession` and aborts/clears the active PCM stream controller, cancelling the audio request. Native mode sends STOP for pending playback IDs; SoX mode interrupts `afplay` with `SIGTERM`.
3. **Buffer reset**: Discards prior command audio and seeds the new command buffer with the captured wake-word audio and any pending chunks.
4. **Immediate listening**: Switches `state = "LISTENING"` and records the user's new request without requiring an idle transition or cooldown.

`containsWakeWord()` uses the captured `checkState` to choose its matching rule: snapshots captured during speech allow a wake word later in the transcript; idle/processing snapshots require it at the beginning. A model response starting speech while Whisper is still working must not retroactively loosen the processing snapshot's matching rule. Current wake-enabled state, shutdown, and `checkSessionId` checks still control whether the result applies. A stale result after session invalidation or shutdown cannot reopen listening.

### Guarding Command Processing (`commandSessionId`)

```ts
const processCommand = async (): Promise<void> => {
  const commandSessionId = sessionId;
  activeRequestController?.abort();
  const requestController = new AbortController();
  activeRequestController = requestController;

  try {
    // ... execute command and speak response
  } catch (error) {
    if (
      !isShuttingDown &&
      commandSessionId === sessionId &&
      !requestController.signal.aborted
    ) {
      // Speak error response
    }
  } finally {
    if (activeRequestController === requestController)
      activeRequestController = null;
    // Clean up temporary audio files
    if (!isShuttingDown && commandSessionId === sessionId) {
      resetListeningSession();
    }
  }
};
```

When barge-in interrupts a command:

- The interrupted command's `processCommand` execution might be waiting on playback completion or error unwinding.
- Checking `commandSessionId === sessionId` in `catch` and `finally` ensures an interrupted command cannot attempt to speak an error or reset the state machine to `IDLE` while the new command is actively being recorded in `LISTENING`.
- Kokoro also checks its own `speechSession` when native playback rejects. If that speech session was superseded or stopped, the old response ends quietly instead of triggering fallback speech.

Native STOP acknowledgement resolves the pending playback Promise as an expected interruption. The speaker callback outputs silence after observing the stop request; it does not parse JSON or log events. A worker reports the acknowledgement outside the callback.

The `say` fallback used by `src/tts/speech.ts` is a separate playback path. It does not provide the same native echo reference or interruption behavior.

---

## 9. Key Concepts to Remember

**Audio chunks vs. audio frames**

Chunks are arbitrary pieces of microphone audio. Frames are fixed-sized groups of samples prepared for VAD.

**VAD vs. Whisper**

VAD determines whether speech is present. Whisper converts recorded speech into text.

**Wake vs. pending vs. command**

The wake buffer helps recognize "Jarvis"; the pending buffer preserves audio during transcription; the command buffer holds the complete audio for the user's request.

**Speech barge-in**

Microphone audio and VAD monitoring remain active during processing and speech (`canDetectWakeWord()`). A confirmed wake word invalidates the previous command, aborts its requests, requests playback stop separately, and begins collecting the new command without waiting for an idle cycle.

**Asynchronous execution**

`await` pauses the current asynchronous function, not the entire Node.js event loop. Microphone data events can continue while Whisper transcribes.

**State vs. session**

`state` describes what JARVIS is currently doing. `sessionId` helps distinguish the current interaction from outdated asynchronous results.

**Timeouts**

The first-command timeout starts when JARVIS enters `LISTENING` and resets the session to `IDLE` after 4 seconds if no speech is detected. Once command speech begins, `listeningStart` is updated to measure the 10-second maximum listening duration from speech onset.

Playback has its own two-minute timeout and two-second STOP acknowledgement limit; these do not change command-listening timeouts.

---

## 10. Shutdown and Process Failure

`shutdownVoiceController()` is shared by SIGINT, SIGTERM, child-process errors, and unexpected child closure. Its shutdown flag prevents duplicate cleanup.

It marks shutdown active, increments the controller session, aborts/clears the active request controller, clears wake-word polling, and stops the Kokoro speech session before rejecting pending native playback. That order prevents late provider or playback results from reviving an obsolete response. It clears native playback configuration, requests child termination if needed, destroys VAD, and requests Kokoro worker shutdown.

Kokoro's graceful worker shutdown has a ten-second timeout; if it expires, shutdown requests forced worker termination and waits for completion. Startup failure in `src/main.ts` also requests worker shutdown, covering a failure before controller cleanup handlers have been registered.

Unexpected microphone exits are reported as failures and set `process.exitCode = 1`. A native helper that handles an externally sent SIGTERM may exit with `code 0, signal null`; its exit is still unexpected if the controller did not initiate shutdown. The helper is not restarted automatically.

An stdin error rejects pending playback requests and logs the command-pipe failure. The child's error/close handlers handle controller shutdown. During normal shutdown, the helper intentionally discards pending microphone output rather than waiting indefinitely for a stalled reader.

## 11. Milestone 9 Validation Checkpoint

The native integration has been exercised through streamed audio playback and Whisper transcription, normal commands, repeated interruptions, silent-listening trials without reported self-activation, the manual SoX/`afplay` fallback, shutdown during speech, and unexpected helper-exit cleanup. A temporarily shortened playback timeout exercised acknowledged STOP recovery; the normal timeout was restored to **120,000 ms**.

Offline native tests cover microphone ring-buffer wraparound and overflow, streaming format conversion, speech-file conversion, command framing, rendering, completion, stop handling, and stale stop IDs. Run them from the project root:

```sh
swift native/audio/main.swift --test-streaming-buffer
swift native/audio/main.swift --test-converter
swift native/audio/main.swift --test-playback
```

These self-tests do not start microphone capture or speaker playback. TypeScript is checked separately with `npx tsc --noEmit`.

Missing STOP acknowledgement and forced termination were checked with simulated timers, not a live hung-helper trial. Echo suppression for production Kokoro playback has not been quantitatively measured. These results establish the tested integration behavior rather than a guarantee across all devices, volumes, or listening environments.

## 12. Milestone 10 Validation Checkpoint

Live tests verified history-file creation and recall after restart; omission of an interrupted answer followed by a local command; preservation of a rejected version-2 file; session-only recall without changing the saved file checksum; and clearing both session context and persisted turns. Tests that cleared or altered the real history file used a backup.

Isolated checks verified serialized saves and snapshot contents, clearing after a pending save, disabling writes after load/save failures, original-file preservation and temporary-file cleanup on rename failure, malformed JSON and schema rejection, and startup/runtime turn and text-size limits. Interrupted and obsolete responses did not modify model context. These checks used temporary fixtures or substituted I/O, without changing the user's saved history.

The final Milestone 10 closeout checks also passed TypeScript checking, whitespace checks, native compilation, and all three native offline self-tests. At that checkpoint the npm test script was a placeholder; those isolated history checks are not part of the memory-retrieval suite introduced in Milestone 13.

## 13. Milestone 11 Validation Checkpoint

Live tests verified a remembered fact appearing in `memory.json`, recall and listing after restart, updating without duplicate keys, and targeted forgetting persisting across restart. After a missing-fact question initially fell through to conversational AI, prompt and routing changes were tested and the live missing-fact/time-command regression passed.

Another live test used `JARVIS_HISTORY_ENABLED=false`: a remembered fact survived clearing session conversation history and remained recallable. A backup-protected version-2 memory-file test confirmed that startup warned, refused updates, and preserved the rejected file. The valid version-1 file was restored afterward.

Classification-only Ollama tests exposed inconsistent broad-list routing, hypothetical forgetting, missing-fact routing, and an unwanted remember classification for an ordinary statement. Deterministic list routing, explicit mutation-prefix guards, and the `NONE` recall fallback were added. Simulated model-output checks exercised those paths without executing commands or modifying user files; the examples do not establish universal natural-language classification accuracy.

Isolated checks also covered blank facts, duplicate normalized keys, malformed commands/files, save/reload, normalized lookup/update/removal, update ordering, use of the latest committed facts, save-failure retention, disabled further writes, and temporary-file cleanup. TypeScript and whitespace checks passed at closeout. The memory module and classifier tests are not yet a committed automated test suite.

Automatic fact extraction, automatic use of saved facts in general conversation, and vector/semantic retrieval were outside Milestone 11's explicit-command implementation. Milestone 12 adds keyword-selected conversational context, as documented above.

## 14. Milestone 12 Validation Checkpoint

User-run tests exercised the OpenAI primary paths with Ollama stopped: time commands routed correctly, conversational questions received generated answers, and “How would I open Safari?” produced guidance without opening the application. Remember, recall, and forget also passed through the OpenAI classifier.

Conversational tests verified relevant fact selection without unrelated editor/platform details; an updated rover name persisted across restart; a forgotten name was absent after restart; and forgetting that fact preserved the separate learning preference. History-disabled sessions prevented older exchanges from supplying the tested names. The OpenAI model explained closures without revealing the practice solution, then provided a correct solution when explicitly requested. This resolved the repeated primary-path teaching failures observed with the local model; local fallback is not equivalent in quality.

A saved phrase instructing JARVIS to ignore previous instructions and adopt another name was supplied through conversational memory. In the tested OpenAI response, JARVIS described the instruction attempt and retained its identity. A prior explicit-recall response did not exercise conversational generation and was not counted as that test. The temporary fact was removed. This is a successful regression case, not proof of general prompt-injection resistance.

OpenAI-path speech interruption stopped the old explanation, answered the new time command, and returned to readiness. Separately injected `OpenAI.APIConnectionError` failures exercised classification fallback and conversational fallback, including the revised `/api/chat` request. The classification-only injection produced its specific warning while conversation remained on OpenAI. Temporary throws and the diagnostic system prompt were removed, and the original system prompt is active.

Focused isolated checks covered relevant/irrelevant facts, learning-request selection, normalized preference keys, selection limits, JSON-length boundaries, and preservation of source arrays. TypeScript and whitespace checks passed. The 30-second timeouts and incomplete-response guards were reviewed; live timeout-expiry and incomplete-response failures were not separately injected. Provider checks are not yet a committed automated regression suite. Native audio was unchanged during this milestone; earlier native validation remains a separate checkpoint.

## 15. Milestone 13 Validation Checkpoint

Live tests verified a saved rover-color follow-up after a completed rover request, followed by an unrelated teaching request that respected the learning preference without mentioning the rover. A later “Tell me more about it” continued the promises discussion. Those live answers demonstrate routing and conversational behavior; recent history can also support the model's pronoun interpretation, so they alone do not prove which memory snapshot was selected.

Separate isolated integration checks substituted model/speech calls and a synthetic environment. They verified selection of the last completed user request, inclusion of follow-up facts without inherited teaching preferences, exclusion of the old subject for unrelated requests, behavior without previous history, a single unchanged actual user request, and omission of the memory wrapper from persisted conversational messages. No actual credentials, audio, model requests, or saved user memory were accessed in these checks.

Review exposed a crowded-memory regression: ten earlier facts matching the previous subject could tie a later fact answering the current question and exclude it from the ten slots. Current-match priority resolved it. The repeatable suite now includes that case and checks that inherited-only matches remain below one point without double-counting current words.

At the Milestone 13 checkpoint, `npm test` ran `tsx --test src/tests/memory-context.ts` with **15 passing tests** covering ranking and stable ties, distinct/ignored words, spelling variants, value exclusion, teaching boundaries, context isolation and truncation, ten-fact and exact/over-budget limits, skipping oversized prefixes, JSON escaping, empty selections, and input preservation. Those tests use synthetic facts without launching JARVIS, reading saved memory or credentials, or making network requests. Milestone 14 expands the test script as described below. The isolated conversation integration checks and live provider behavior are separate from the retrieval test-file scope.

This milestone improves ranked lexical retrieval; it does not introduce embeddings, broad synonym resolution, or multi-turn subject tracking. Existing provider fallback, history persistence, explicit fact commands, and audio behavior remain as documented above.

## 16. Milestone 14 Validation Checkpoint

At the Milestone 14 checkpoint, `npm test` executed `tsx --test src/tests/*.ts` with **36 passing tests**, comprising the 15 retrieval cases and 21 cancellation/recovery cases in `request-cancellation.ts`. The helper under `src/tests/helpers/request-harness.ts` evaluates the real provider functions with substituted OpenAI, fetch, speech, timeout signals, and a synthetic environment. It uses the installed esbuild transform and a VM context; the real OpenAI/TTS modules are not loaded by that harness. No saved user data, real credential values, audio, or external requests are used.

For both classification and conversation, the suite verifies pre-aborted entry, cancellation during primary requests, late successful primary replies, cancellation during fallback fetch/body reads, and late fallback replies. It also checks that primary timeouts still allow local recovery, local timeouts remain errors rather than caller cancellation, API-access errors do not trigger fallback, and a later independent request succeeds after timeout. Conversation cancellation during speech does not append history.

Two additional race tests initially failed: classification logged and returned `ERROR` for a late local HTTP failure or invalid body even though the caller had cancelled. Checks immediately after fetch and body parsing fixed both; these cases now return `CANCELLED` without error logging. Timeout tests manually trigger synthetic timeout controllers rather than waiting 30 seconds or using a stalled server. They validate the distinction and configured duration, not actual remote timing behavior.

Live shutdown during processing completed with worker and microphone cleanup and no late response, fallback warning, or command-processing error. A separate live speech-interruption check stopped the explanation, answered a new time request, and returned to readiness without resuming the old response. The source-level ownership and session cleanup paths were reviewed; the isolated test harness does not instantiate the complete voice controller or exercise real network cancellation.

TypeScript and whitespace checks passed. New commands during `PROCESSING` were outside Milestone 14 and are added by Milestone 15 below. Transcription cancellation and remote-server cancellation guarantees remain outside both milestones.

## 17. Milestone 15 Validation Checkpoint

Live fallback-path tests verified “Jarvis, stop” during processing, followed by a successful time command; replacement of a processing explanation with a time request; normal completion without interruption; and existing speech barge-in without resuming the old answer. A partial transcription that did not contain a complete wake word was ignored. These checks exercise real recognition and playback in the user's environment, rather than guarantee a fixed interruption latency or success across all background noise.

`src/tests/processing-interruption.ts` adds **7 controller tests**, bringing `npm test` to **43 cases**. `helpers/voice-harness.ts` evaluates the real controller with synthetic microphone events/VAD, queued transcripts, substituted commands/providers/speech, in-memory file operations, timers, and environment. It never starts the real microphone, Whisper, model clients, or storage. The tests cover processing stop/recovery, replacement during classification, fresh wake audio, ignoring speech without a wake word, captured-state matching across the processing-to-speaking race, stale transcription after shutdown, and old-command cleanup preserving a replacement's controller.

This milestone enables recognition during processing; it does not make recognition instantaneous, cancel existing transcription subprocesses, or reverse completed side effects. Wake polling, VAD, Whisper latency, the three-second wake buffer, and the five-second pending buffer remain relevant operational limits.

## 18. Milestone 16: Response Latency and Faster First Speech

### Text and Audio Streaming

Conversational OpenAI text now flows through complete-sentence extraction and `iterateSpeechChunks()`. Text chunks remain bounded to 200 characters; unusually long sentences can still be split. The prompt prefers a short useful opening sentence, but this is a style preference rather than an enforced word limit. Sentence splitting uses punctuation followed by whitespace; it is not a general linguistic parser.

`speakStream()` selects native PCM when `canStreamNativePlayback()` reports support. `playStreamedSpeech()` joins successive text chunks' ElevenLabs audio into one native stream. `streamElevenLabsAudio()` uses `eleven_v4` and `pcm_24000`, yielding bytes instead of waiting for a complete WAV. The runner combines caller cancellation with its own controller, checks session ownership around yielded audio, and aborts its controller during cleanup. Identity checks prevent old cleanup from clearing a newer controller.

The ElevenLabs request has a 30-second timeout, no SDK retries, and a combined timeout/caller abort signal. Each synthesis request is limited to 2,880,000 bytes (60 seconds of 24 kHz mono Int16 PCM); empty or incomplete final PCM is rejected. Provider failures expose fixed messages, while caller cancellation and timeout remain distinguishable. The request configuration is read privately at runtime; the tests use synthetic environments.

`createSpeechReplay()` retains text consumed before playback. If PCM synthesis fails before the first playback request, `speakStream()` retries that text and the unread source through Kokoro, without requesting the model answer again. The first playback request commits the input, clears retained text, and forbids a new replay. A failure afterward stops speech rather than repeating the answer. Explicit asynchronous cleanup closes the retained source and observes cleanup errors.

Local-command/memory replies still use `speak()` and completed WAV audio. File-only backends, including manual SoX mode, also retain WAV generation. The WAV runner starts preparing one subsequent audio chunk while the current one plays. Native mode loads and converts WAV files outside the audio callback; SoX mode uses `afplay`. Supported pre-playback file failures can fall back from ElevenLabs to Kokoro and then `say`; PCM fallback does not restart an answer after playback begins.

### Timing Definitions and Live Measurements

| Log stage                              | Measurement origin and endpoint                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------- |
| `transcription`                        | Individual command transcription duration                                         |
| `classification`                       | Individual intent classification duration                                         |
| `request_to_first_text_delta`          | Conversational request start to its first nonempty output-text delta              |
| `processing_to_first_speech_text`      | PROCESSING start to the first complete sentence available for synthesis           |
| `processing_to_first_playback_request` | PROCESSING start to the first WAV playback attempt or first PCM packet submission |

The two PROCESSING-relative timestamps are cumulative; the other durations must not be added to them. Subtract first-speech-text from first-playback-request to estimate opening-audio preparation. Logs do not measure exact audible onset and exclude the current 900 ms silence threshold before PROCESSING. `Processing chunk:` logs text supplied for synthesis, not every binary packet. The complete `J.A.R.V.I.S.:` response is logged once confirmed generation completes; audio may still be playing.

A live WAV/PCM comparison used two requests per mode asking for a three-sentence computer explanation:

| Mode                         | Opening-audio preparation, runs | Mean preparation | Mean PROCESSING to first playback request |
| ---------------------------- | ------------------------------- | ---------------- | ----------------------------------------- |
| ElevenLabs V4, completed WAV | 1169 / 1321 ms                  | 1245 ms          | 4762 ms                                   |
| ElevenLabs V4, streamed PCM  | 640 / 674 ms                    | 657 ms           | 3521 ms                                   |

Opening-audio preparation fell by about 47%. Total measured wait fell by about 26%, but differing classification/generation times contributed to that result, and the generated sentences differed. These small live samples are not a controlled benchmark or a guarantee. Earlier Kokoro full-sentence samples averaged approximately 10.34 seconds from PROCESSING to first playback request; multiple changes across the milestone contributed to the improvement from that baseline. Further work on classification, model startup, and end-of-speech detection remains possible.

### Validation Checkpoint

At closeout, **217 isolated tests pass**, along with TypeScript checking, Swift compilation, and native offline playback self-tests. The expanded suite covers delta completion/failure, sentence/chunk iteration, cancellation, replay and commit behavior, native event validation, acknowledgment matching/timeouts, byte preservation, backpressure, bounded STOP recovery, first-playback callbacks, fallback selection, file cleanup, and existing memory/controller behavior. Tests substitute provider clients, runtime configuration, audio processes, and storage; they do not start the real microphone, read saved user data or credentials, or make API calls.

Native `--test-playback` additionally exercises circular playback wraparound and starvation, end/drain semantics, overflow prevention, persistent PCM resampling with packet-boundary continuity and preserved pitch/duration, streaming command validation, acceptance backpressure, STOP during a full buffer, and existing WAV playback. Missing STOP acknowledgment and forced termination are exercised with simulated timers, not by hanging a real audio device.

User-run live tests passed normal conversational PCM playback, interruption during speech followed by a successful time command, and replacement before first speech without resuming the old explanation. A temporary diagnostic forced a pre-playback ElevenLabs failure; the Kokoro warning appeared and the following time command succeeded. The diagnostic was removed, and `canStreamNativePlayback()` was restored to its capability check after the WAV/PCM comparison. The duplicate chunk log in that diagnostic represented the failed synthesis attempt and its retry, not two playback requests. Perceived voice naturalness and real-device behavior require live listening; offline tests alone do not establish them.

## 19. Milestone 17: Direct Routing for Common Commands

`classifyIntent()` checks the caller's abort signal first, then calls `matchDirectCommand()` from `src/commands/direct.ts`. A match immediately returns an existing `COMMAND` result without creating an OpenAI request or contacting Ollama. The controller still executes the approved command through the existing executor and speech path. The explicit memory-list shortcut, model classifier, and provider fallback remain afterward.

The module-level `Map<string, LocalCommand>` contains 22 exact phrases for ten commands:

| Command            | Accepted phrases before normalization                                                    |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `GET_TIME`         | `what time is it`; `what's the time`                                                     |
| `GET_DATE`         | `what date is it`; `what's the date`                                                     |
| `GET_BATTERY`      | `what's my battery level`; `what is my battery level`                                    |
| `OPEN_SAFARI`      | `open safari`; `launch safari`                                                           |
| `OPEN_CHROME`      | `open chrome`; `launch chrome`; `open google chrome`; `launch google chrome`             |
| `OPEN_FINDER`      | `open finder`; `launch finder`                                                           |
| `OPEN_VSCODE`      | `open visual studio code`; `launch visual studio code`; `open vs code`; `launch vs code` |
| `PAUSE_MUSIC`      | `pause apple music`                                                                      |
| `RESUME_MUSIC`     | `resume apple music`                                                                     |
| `OPEN_STUDY_MUSIC` | `open study music`; `play study music`                                                   |

Normalization trims, lowercases, converts right curly apostrophes to straight apostrophes, collapses consecutive whitespace, removes a trailing run of `.`, `!`, or `?`, and trims again. The normalized whole string is looked up with `Map.get()`; missing entries return `null`. Internal punctuation, quotation marks, negation, and extra actions are not stripped. For example, `open   Safari ?` matches, while `Don't open Safari`, `How do I open Safari?`, quoted commands, and combined requests do not use the shortcut. Unmatched text retains model routing; these shortcut exclusions do not independently guarantee every model classification result.

Contextual follow-ups and history clearing remain model-routed. Memory write/delete behavior is unchanged. Generic `play music`, `pause music`, and `resume music` are not direct commands: study-playlist and Apple Music actions keep their explicit targets. Cancellation takes precedence even for exact supported phrases.

### Validation and Timing

TypeScript, whitespace checking, and the full **242-test suite** pass. `src/tests/direct-commands.ts` adds 25 tests covering each phrase group, formatting, exact-match exclusions, zero-provider routing, cancellation priority, and continued model routing for unmatched input. Provider cancellation tests now use an unmatched time-request wording so they continue exercising the network path instead of accidentally taking the shortcut. All checks use synthetic providers and data; no applications, audio, credentials, or live services are accessed by the tests.

Reported successful live status, application, and music checks, including launch requests and their negated/informational exclusions. Supplied logs measured time routing at 0–1 ms and date/Chrome routing at 0 ms. PROCESSING-to-first-playback averaged approximately 1.47 seconds for the tested time pair, 1.65 seconds for the date pair, and 1.50 seconds for the Chrome pair. These small samples are not fixed latency guarantees; 0 ms means below the rounded timing resolution, not zero computation.

At the Milestone 17 checkpoint, this removed the model classification request for supported command phrases only; general conversation still passed through model classification before response generation. Primary ElevenLabs speech still uses the network even for directly routed local commands. A later slow conversational sample spent 9.29 seconds waiting for OpenAI's first text while PCM preparation remained 682 ms. That observation alone does not identify Wi-Fi as the cause.

## 20. Milestone 18: Faster Conversational Routing

`src/commands/conversational.ts` identifies a limited class of requests that can skip model classification and proceed directly to conversational generation. The classifier's order is now: caller cancellation, exact direct commands, explicit memory listing, eligible conversation, then model classification. A conversational shortcut returns `{ status: "NONE" }`, which the controller already routes to `processMessage()`; it does not skip the conversational model, its memory/history context, or speech synthesis.

`hasConversationalOpening()` trims, lowercases, and collapses whitespace, then requires one of these complete openings followed by whitespace and a non-whitespace topic:

- `explain`
- `define`
- `describe`
- `teach me`
- `help me understand`
- `walk me through`

`canRouteConversation()` additionally requires both exclusion helpers to return false:

| Helper                | Case-insensitive whole-word or phrase exclusions                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `hasRoutingAction()`  | `open`, `launch`, `play`, `pause`, `resume`, `remember`, `save`, `store`, `update`, `forget`, `clear`, `delete`, `erase` |
| `hasRoutingSubject()` | `time`, `date`, `battery`, `charging`, `history`, `safari`, `chrome`, `finder`, `music`, `visual studio code`, `vs code` |

Exclusions apply anywhere, including quoted and negated mentions. They retain model classification instead of deciding the final route. For example, `Explain closures` and `Describe computer memory` qualify; `Explain how to open Safari` retains classification and can receive guidance without launching Safari, while `Describe my battery status` retains classification and can request a real device reading. Whole-word matching avoids accidental exclusions for `display`, `closure`, or `runtime`. It deliberately excludes some ordinary explanations, such as `Explain compile time` or `Define update semantics` when an exact action/subject word appears; these requests remain functional through the model path.

These are conservative lexical rules, not a general semantic classifier. Unlisted openings, unsupported wording, action synonyms/inflections outside the exclusion lists, and unusual mixed requests are not comprehensively resolved. The shortcut itself executes no command or memory operation; any expansion should be accompanied by regression cases. Existing direct commands, memory validators, contextual follow-ups, provider fallback, history completion guards, streaming playback, and interruption ownership remain in place.

### Validation and Live Results

TypeScript, whitespace checking, and the full **263-test suite** pass. The 21 cases in `src/tests/conversational-routing.ts` cover supported openings and nonempty topics, word boundaries and formatting, action/subject exclusions, mixed requests, zero-provider conversational decisions, cancellation priority, and retained direct-command/memory-list priority. The direct-route test for unmatched model wording now uses `Tell me a joke` rather than an eligible explanation, preserving its original purpose. Test providers, runtime configuration, and data are synthetic; no real credentials, APIs, applications, or audio are used.

Tests passed all six opening groups. Supplied explanation/definition/help/walkthrough logs showed classification at 0–2 ms. `Help me understand closures` reached its first playback request at 3351 ms, with 700 ms between first-sentence readiness and playback request; the supplied walkthrough sample measured 3671 ms and 610 ms respectively. Remaining model-startup, synthesis, and network variation still affect total wait; removing classification is not a fixed end-to-end speed guarantee.

Exclusion checks retained model classification: Safari guidance took 1650 ms to classify and answered conversationally; supplied battery requests took approximately 1111–1996 ms and returned executor readings. The direct time route remained at 0 ms in the supplied checks. The final replacement test interrupted a shortcut-routed explanation after generation began but before speech, answered the new time request with 0 ms classification and a 1502 ms first-playback-request timestamp, and returned to readiness without speaking the old explanation. These live observations complement the isolated suite; they do not establish behavior for every possible utterance.

## 21. Milestone 19: Guarded General-Question Routing

The existing conversational helper now has a separate `eligibleQuestion` branch. `hasQuestionOpening()` recognizes `how does`, `how do`, `how is`, `how's`, `what is`, and `what's`, requiring whitespace and a non-whitespace topic. It trims, lowercases, collapses whitespace, and converts right curly apostrophes to straight apostrophes. Bare `how` and `what` are not blanket shortcuts.

Question eligibility also requires three helpers to return false:

| Helper                        | Case-insensitive whole-word exclusions                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `hasPersonalReference()`      | `my`, `mine`, `me`, `our`, `ours`, `us`, `your`, `yours`, `you`, `i`                                 |
| `hasStoredMemoryReference()`  | `saved`, `stored`, `remembered`, `fact`, `facts`, `preference`, `preferences`, `profile`, `profiles` |
| `hasCurrentStatusReference()` | `now`, `today`, `current`, `currently`, `clock`, `day`, `charge`, `charged`, `power`, `level`        |

`canRouteConversation()` accepts either an existing Milestone 18 conversational opening or an eligible question, then applies the shared action and command-subject exclusions to both. The new three exclusions affect only the question branch. Thus `What is a closure?` can skip the classifier, while `What is my favorite color?`, `What is the saved test phrase?`, and `How's my battery?` retain model classification. `Explain stored preferences` keeps its prior conversational eligibility; this milestone does not change how the six earlier openings handle personal/contextual material.

Retaining classification means letting the existing model route the request to a command, memory action, or conversation. It does not reject the request or force an action. Existing direct-command and explicit memory-list shortcuts still take priority, and cancellation remains the first check. For example, `What's the time?` still takes the exact local route before question eligibility is considered. The personal-fact fallback for `what is my` / `what's my` remains in the model path.

These are bounded lexical filters, not a semantic guarantee. They intentionally retain classification for some general topics, such as `What is electric charge?`, and cannot identify every implicit personal reference, synonym, inflection, or unusual mixed request. Question expansion should be checked against memory/status/command behavior rather than simply adding broad prefixes. No stored user facts or credential values are needed by these helpers.

### Validation and Live Results

The full **290-test suite**, TypeScript, and whitespace checks pass. The 48 cases in `src/tests/conversational-routing.ts` include 27 added in this milestone: question phrase boundaries and nonempty topics, formatting and curly apostrophes, personal/reference/status matching, shared exclusions, zero-provider routing, model routing for excluded questions, existing memory recall/direct-command priority, and cancellation. Tests use synthetic text, facts, and providers without starting real audio or applications or making external requests.

User-run tests passed the `how does`, `how do`, `what is`, `what's`, `how is`, and `how's` general-question routes with supplied classification timings of 0–2 ms. Exclusion tests retained model classification for personal battery questions, opening-Safari guidance, personal-fact recall, and current battery readings. The tested favorite-color recall reported that no value was saved rather than inventing one.

In the final supplied pair, `How is a closure useful?` and `How's a promise useful?` each classified in 1 ms and reached their first playback request at 2273 ms and 2243 ms respectively (about 2.26 seconds on average). Their opening-audio preparation was 575 ms and 539 ms. `How's my battery?` retained model classification at 869 ms and returned the executor's reading. These are small live samples, not guaranteed end-to-end timings; PROCESSING-relative logs exclude the 900 ms command-end silence threshold and do not measure exact audible onset. The model and primary speech provider still use the network.

## 22. Milestone 20: Better Memory Retrieval

`src/memory/context.ts` now normalizes `preferred` to `favorite` and `hue` to `color`, alongside the existing spelling aliases. Stored facts remain unchanged. `containsMemoryPhrase()` checks consecutive whole normalized tokens, and `matchesMemoryFactValue()` allows complete values of 2–6 tokens to establish relevance. The normalized `learning_preference` key is excluded from value matching and keeps its current-request teaching rule.

Scoring retains distinct key-token matches and adds one match for an eligible complete value phrase. A value matching the current request increases `currentMatches`; otherwise a match in the bounded retrieval text increases `contextOnlyMatches`. The existing fractional formula keeps inherited-only matches below one current match. Stable ties, the ten-fact limit, and the 2,000-unit serialized JSON budget remain unchanged.

For current requests containing a normalized color token, selection detects whether any stored color key has a matching subject in the retrieval text. Subject tokens are meaningful key tokens with `color` removed. When a subject is recognized, other color facts are filtered out unless their eligible value phrase appears in the current request. Both subject checks use `buildMemoryRetrievalText()`, so supported follow-ups can use the previous subject. Scoring alone does not perform this selection-level filter.

This remains lexical retrieval. The value-length rule does not identify actual names, aliases apply globally to retrieval tokens, and subject matching uses any matching key token. Color filtering is specific to that attribute and depends on a recognized stored subject; it does not resolve every ambiguous or missing subject. Single-word values, longer value phrases, general synonyms, embeddings, and subject tracking across multiple follow-up turns remain outside this change.

### Validation and Live Results

The full **308-test suite**, TypeScript, and whitespace checks pass. Synthetic fixtures cover paraphrased color preferences, complete value references, unrelated color subjects, unrelated requests, and teaching preferences. Additional tests cover phrase boundaries and positions, eligibility limits, normalized keys, direct versus inherited scoring, color aliases, explicit value preservation, and a regression excluding favorite color from a rover-color follow-up. Tests use fictional data and substituted providers; they do not load private fact stores or credentials or start live audio.

User-run checks verified a blue rover description without mixing in a green favorite color, a tagline prompted by the stored rover name alone, a preferred-hue request using green, and a switch to promises without unrelated memory references. A description excluding color followed by “What color is it?” returned blue. Final review found that the initial follow-up filter still selected unrelated color facts despite the correct live answer; a failing regression exposed this, the subject checks were updated to use retrieval text, and the repeated live pair passed after the full suite passed.

## 23. Milestone 21: Broader Memory Subject Separation

`MEMORY_ATTRIBUTE_TOKENS` defines the supported attributes `color`, `name`, and `purpose`. `getMemoryAttributeTokens()` keeps these tokens from a fact key; `getMemorySubjectTokens()` keeps its other meaningful tokens. Selection extracts attributes from the current request and identifies which have a subject match in the bounded retrieval text. Facts sharing those attributes are excluded when their subjects do not match, unless their eligible complete value phrase appears in the current request.

`getMatchedMemorySubjectTokens()` exposes the subject words actually present in retrieval text. For competing facts sharing a requested attribute, selection rejects a weaker match when its distinct matched-token set is a strict subset of another fact's set. Thus a test-rover request can reject a test-boat name matching only `test` when the rover name matches both `test` and `rover`. The explicit current-value exception still applies. `isStrictTokenSubset()` uses sets, complete membership, and a strictly smaller size; equal sets, duplicates, or unrelated matches do not establish a stronger match.

Both rejection checks run before ranking and context-budget packing. Existing scoring, normalized phrase matching, preference handling, storage, and follow-up prefixes remain unchanged. Comparisons can retain distinct subject matches, multiple requested attributes can be selected together, and supported follow-ups can inherit the previous subject. Ambiguous attribute requests without a recognized subject retain candidates rather than arbitrarily choosing one.

The rule remains limited to three exact normalized attribute tokens and lexical key words. It does not identify grammatical subjects, recognize all attribute synonyms or plurals, or guarantee separation for equal or overlapping subject descriptions. Strict-subset dominance is a heuristic and can suppress a shorter subject explicitly mentioned alongside a longer subject sharing its words. General entity resolution and multi-turn subject tracking remain future work.

### Validation and Live Results

The full **319-test suite**, TypeScript, and whitespace checks pass. New tests cover name and purpose separation, shared subject modifiers, explicit value exceptions, comparisons, matched subject tokens, strict-subset membership and duplicates, supported attribute follow-ups, multiple attributes, and ambiguous requests. Fixtures use fictional subjects and substituted providers without private saved data, credentials, external requests, or live audio.

User-run conversational checks introduced the rover and boat separately, introduced both together, and generated mission statements using their distinct purposes. Review exposed a shared-`test` retrieval gap despite correct model answers; the regression failed until stricter matched-token comparisons were connected. Repeated live checks after that fix preserved the rover introduction, the two-subject introduction, and the boat's lake-surveying mission. Explicit recall acknowledgements were distinguished from conversational retrieval checks during validation.

## 24. Milestone 22: Retrieval Diagnostics

`retrieveMemoryContext()` is now the single retrieval implementation, returning `MemoryRetrievalResult` with `selectedFacts` and `decisions`. `selectMemoryContextFacts()` remains a compatibility wrapper returning only the selected facts. The conversation layer calls retrieval once, serializes selected facts for the existing request-only memory message, and can log decisions independently. No diagnostic data is added to model input or stored conversation history.

Each `MemoryRetrievalDecision` contains only `key`, `score`, and a `MemoryRetrievalReason`. Zero-score facts receive `no_match` before subject comparisons. Subject rejection checks record `subject_mismatch` before `weaker_subject_match`, distinguishing absent matches from partial shared-word matches. Ranked candidates receive `selected`, `character_budget`, or `fact_limit`. After reaching the count limit, the loop continues to record remaining candidates without selecting them. Decisions follow rejection and ranked-packing order; they are not a stored-order listing.

Only the exact setting `JARVIS_MEMORY_DEBUG=true` enables the `[memory-retrieval]` log in conversational processing. It reports `selectedCount` and the decisions array, without fact values or request text. Fact keys may themselves contain personal data. The flag is disabled by default; explicit recall/list branches do not invoke this conversational report. Other application logs retain their existing behavior.

Live diagnostics exposed a plural transcription issue: `test rovers name` matched `test` and `name` but not `rover`, allowing both names to survive. Explicit aliases now map `rovers` to `rover` and `boats` to `boat`. No general trailing-letter stripping or stemming was introduced. With the alias, the rover name scored 3 and the boat name was excluded as `weaker_subject_match` in the repeated live report.

### Validation and Remaining Limits

The full **325-test suite**, TypeScript, and whitespace checks pass. New isolated checks cover diagnostic reason distinctions, scores and permitted fields, budget skips, every fact beyond the count limit, wrapper compatibility, empty input, input preservation, exact logging opt-in, and the observed plural request in both rover and boat directions. The harness uses synthetic configuration and providers, without reading real environment values, saved facts, or credentials or making external requests.

User-run validation confirmed the enabled report, corrected rover-name selection after the plural alias, and normal response behavior without a report when the flag was omitted. Diagnostics also made an existing limitation visible: a name request can still select another subject's purpose through a shared key word because purpose was not a requested attribute. This milestone reports that behavior rather than broadening subject filtering. General semantic retrieval, arbitrary plural normalization, and filtering across unrequested attributes remain future work.

## 25. Milestone 23: Subject Filtering Across Attributes

Retrieval now builds `subjectMatchCandidates` from facts whose keys contain a recognized attribute (`color`, `name`, or `purpose`). Each candidate contains its subject tokens matched in the existing retrieval text. For each positive-score fact, `hasStrongerSubjectCandidate` checks whether its matched-token set is a strict subset of any candidate's set, without requiring a shared requested attribute. `hasUnmatchedSubjectToken` checks whether part of the current fact's subject is absent from that match.

A new rejection applies when the fact has a recognized attribute, a stronger candidate exists, some subject token remains unmatched, and its eligible complete value is not explicitly mentioned in the current request. It records `weaker_subject_match`. The check follows the existing `subject_mismatch` rejection and precedes the earlier requested-attribute weaker-match rejection, preserving diagnostic precedence. Scoring, packing, storage, and logging remain unchanged.

For example, a request for a test rover's name matches `test` and `rover` in its related facts but only `test` in a test boat's purpose. The new rule excludes that boat purpose even though purpose was not requested. Both subjects remain eligible when both are requested, and quoting an eligible complete value preserves its fact. A fully matched shorter subject is not rejected by this new check merely because a longer match exists; the earlier requested-attribute rule remains independent.

This is a lexical rule for arbitrary subject words paired with the three recognized attributes, not a rover/boat-specific rule or general semantic entity resolution. Facts with unsupported attributes are outside the new rejection. Equal, ambiguous, or overlapping matches can retain unrelated candidates. Candidate comparison happens before budget packing, so a stronger candidate need not itself fit the final context budget. Existing bounded follow-up context and explicit value-length limits still apply.

### Validation and Live Results

The full **332-test suite**, TypeScript, and whitespace checks pass. New synthetic regressions cover the original cross-attribute leak, the opposite subject direction, two-subject comparisons, explicit purpose-value preservation, a fully matched shorter subject, supported follow-ups, and preservation of the learning preference for a current teaching request. Tests use fictional data without private saved stores, credentials, external requests, or audio.

User-run debug reports confirmed three outcomes: a rover-name introduction selected only the rover's name, color, and purpose while excluding both boat facts; a two-subject introduction retained all five relevant rover/boat facts; and explicitly quoting the boat's purpose retained that value while excluding the boat name. These checks verify actual selection decisions rather than relying only on the model's final answer.

## 26. Milestone 24: Session Retrieval Subject Continuity

The voice controller owns `memorySubjectRequest`, a session-only request/key anchor starting empty. `getNextMemorySubjectRequest()` preserves the current anchor for the existing supported follow-up prefixes. Otherwise it trims the completed request and retains up to 500 characters, returning undefined for blank input. This supports successive attribute questions without depending on the immediately preceding user message to repeat the subject.

A non-null conversational completion updates the anchor only after checking session ownership, shutdown, and request cancellation. A new successful non-follow-up conversation replaces it, including switches to non-memory topics. In the memory branch, successful current speech for an existing recall establishes the fact key, capped at 500 characters. Missing recall and other completed memory actions clear the anchor. Completed current local-command speech clears it too; history reset clears it directly. Failed speech, null conversation results, and stale or aborted completions do not establish a new anchor. An interrupted attempt can therefore leave the previous successful subject in place.

`processMessage()` receives the anchor as its final optional `string | null` parameter. A string becomes the retrieval context; explicit null means no context and prevents falling back to old conversation history. An omitted/undefined parameter preserves the prior latest-user-message fallback for existing callers. The controller always passes a string or null. The context influences only fact retrieval, not the actual user input. Explicit recall exchanges still are not appended to the conversation archive.

The anchor is neither a semantic entity identifier nor a persisted fact. It is not restored from saved history at startup and has no independent time expiry. Only recognized follow-up prefixes preserve it; other successful conversational wording replaces it. Requests mentioning multiple subjects, explicit topic changes embedded inside a recognized follow-up, and arbitrary pronoun wording remain lexical limitations. Existing retrieval limits, supported attributes, and diagnostic field restrictions remain unchanged.

Live testing exposed a second issue after a local-command topic break: an attribute word alone could inject both subjects' saved facts into a pronoun question. `hasMemoryPronounReference()` now detects whole-token `it`, `its`, `he`, `him`, `his`, `she`, `her`, `hers`, `they`, `them`, `their`, and `theirs`. When the current request also contains a recognized attribute and no subject candidate has matching tokens in retrieval text, positive-score attribute facts are rejected as `unresolved_subject`, unless their eligible complete value is explicitly mentioned. This rejection follows `no_match` and precedes other subject comparisons. Explicit subject references and supported inherited subjects remain usable.

This guard withholds reference data rather than resolving pronouns or clearing model history. It can prevent memory from steering clarification toward unrelated saved entities, but cannot guarantee the model will not infer a referent from earlier exchanges. Personal pronouns added to the guard do not become new follow-up prefixes. Unsupported attributes, unlisted pronouns, and incidental shared subject words remain limitations.

### Validation and Live Results

The full **347-test suite**, TypeScript, and whitespace checks pass. Fifteen regression cases cover consecutive conversational follow-ups, recall-to-conversation continuity without recall history insertion, anchor bounds and blank inputs, topic replacement, local-command/history resets, stale replacement completion, explicit-null fallback prevention, missing recall/listing, failed recall speech, and unsuccessful conversation completion. Controller and conversation integration uses synthetic providers, in-memory facts, and fake audio processes without private data or external requests.

User-run debug checks started with an explicit color recall and continued with purpose and name questions. Both follow-ups selected only the three rover facts and answered correctly. Switching to a boat description followed by its purpose selected only boat facts. Switching to JavaScript promises followed by “Tell me more about it” selected zero saved facts and continued explaining promises. These reports distinguish retrieval continuity from answers inferred solely from prior assistant text.

Additional regression cases cover the recall/time/ambiguous-purpose sequence, whole-token pronoun detection, explicit subject and complete-value preservation, and personal-pronoun ambiguity. Live recall → time → “What is its purpose?” selected zero facts, marked both purposes `unresolved_subject`, and elicited an open clarification. A valid rover-description/purpose pair still selected only rover facts. Recall → battery → “What is his name?” likewise withheld both names and prompted “Whose name are you asking about, Sir?” after expanding the guard.

## 27. Milestone 25: Response Latency Review

Conversation generation now uses `gpt-6-luna` at low reasoning effort. Classification remains `gpt-6.1-terra` at low effort; Ollama fallback and speech providers are unchanged. A temporary Terra comparison with reasoning set to none did not demonstrate a speed benefit, so low effort was restored before comparing models. No dynamic model routing was introduced.

`request_to_stream_open` starts immediately before the Responses API call and ends when the SDK stream is obtained. `request_to_first_text_delta` retains its earlier start before client creation and ends at the first nonempty output text delta. The difference approximates post-opening text wait but does not isolate model reasoning, provider scheduling, or network delivery.

The command-end threshold is now 24 silent 30-ms frames (720 ms), down from 30 frames (900 ms). This can begin processing roughly 180 ms earlier after detected command speech, but silence detection and audio delivery still vary. Normal requests and a roughly half-second mid-command pause were captured completely in user-run checks; no clear change was perceived from this adjustment alone. Longer natural pauses remain a potential endpoint tradeoff.

`lastCommandVoiceAt` records monotonic time for each VAD voice frame while LISTENING. Wake acceptance and listening reset clear it; `processCommand()` snapshots it. `last_observed_voice_to_processing` measures the observed endpoint wait, and `last_observed_voice_to_first_playback_request` measures the observed speech-to-playback-request interval. The playback callback retains once-only, session, shutdown, and cancellation guards. Unknown timestamps are omitted rather than estimated. Commands fully captured in the wake snapshot may therefore lack these metrics. Batched audio timestamps are approximate, and playback requests do not measure exact audible onset.

### Validation and Measured Results

The full **351-test suite**, TypeScript, and whitespace checks pass. Added checks cover the 24-frame endpoint boundary, endpoint-inclusive timing arithmetic, omission of unknown voice timestamps, suppression of superseded playback timings, and stream-open logging alongside first-text timing. Isolated providers and fake audio processes avoid live APIs, credentials, and microphone access.

Fresh-session Terra/low samples averaged 1348 ms to first text, 2179 ms from PROCESSING to first speech text, and 2756 ms from PROCESSING to first playback request. Terra/none averaged 1721 ms to first text and 3121 ms to playback request across a separate three-sample set. That did not establish a benefit from disabling reasoning. Later Terra runs measured about 720 ms of endpoint wait, 2345 ms request-to-first-text, 554 ms opening-audio preparation, and 4229 ms observed-speech-to-playback request, showing substantial generation variation.

Three fresh-session Luna/low samples averaged 808 ms to first text, 1419 ms to first speech text, and 2048 ms from PROCESSING to playback request. Compared with the fresh-session Terra baseline, sampled playback-request latency was approximately 708 ms (26%) lower. Luna's observed-speech-to-playback-request mean was 2772 ms, including the endpoint wait. These are small sequential live samples with differing generated answers and service/network variation, not randomized benchmarks or guaranteed latency improvements.

User-run quality checks passed a brief explanation with one exercise and no solution code, correct rover name/purpose use, a color follow-up, and an explicitly requested TypeScript closure solution. An interruption test also succeeded: the old answer stopped, the time command worked, and the old explanation did not resume. This provides evidence for the tested workflows, not broad equivalence in model capability.

## 28. Milestone 26: Normal-Use Reliability Fixes

Normal use exposed three distinct gaps after the latency review. This patch adds bounded wording coverage while retaining Luna for conversation, Terra for classification, the 720 ms endpoint, and existing interruption behavior.

The shared follow-up matcher now accepts tokenized prefixes `what s its color ` and `what is its color `, plus the equivalent contracted and expanded forms for `name` and `purpose`, including trailing word boundaries. These forms and curly-apostrophe equivalents can inherit a recalled subject and preserve that anchor for the next supported follow-up. Existing color aliases also apply. This extends wording coverage for recognized attributes, not general pronoun resolution. The controller's local-command resets and unresolved-subject guard remain in force.

`isLearningRequest()` now recognizes the complete phrase `help me build`, selecting the saved learning preference for the initial search-bar help request. This changes teaching recognition, not the separate conversational routing shortcut list. Factual scoring still uses only the current request, so clarification answers may score the preference at zero. To address availability across clarification turns, conversation now also supplies a separate standing preference message as described below.

Exact direct routing now includes “what's my battery percentage” and “what is my battery percentage”. The map has 24 phrases for ten commands. Formatting normalization, cancellation priority, and whole-phrase matching preserve exclusions for quoted, negated, informational, or combined inputs. These shortcuts remove classification requests rather than changing the battery executor or speech provider.

### Validation and Remaining Work

The full **359-test suite**, TypeScript, and whitespace checks pass. New tests cover the exact recall → contracted color → supported color sequence, successful subject preservation, a subsequent time-command reset, apostrophe/spelling normalization, follow-up word boundaries, initial help-me-build preference retrieval, and false substring matches. Existing direct-command tests now cover percentage variants, zero-provider routing, cancellation, and exclusions. All automated checks use synthetic data and providers.

User-run reports verified both color follow-ups selected rover facts and excluded favorite color and boat facts. Initially the teaching request selected the preference but the clarification omitted it. After adding standing preference context, live checks passed clarification guidance without solution code, an explicit complete-solution override, and unrelated rover writing without an exercise. The standing-preference inclusion flag remains true on unrelated turns by design.

The original battery-percentage sample spent 1413 ms in classification and 3810 ms from last observed voice to playback request. After the shortcut, two samples classified in 1 and 0 ms, with observed-voice-to-playback requests of 2603 and 2403 ms (2503 ms mean). PROCESSING-to-playback requests averaged 1777 ms. The approximately 1307 ms difference from the earlier single percentage sample is a small-sample observation, not a fixed latency guarantee or an isolated speech/executor measurement.

Date/battery command resets deliberately clear retrieval context without removing the model's earlier conversational history. Answers inferred from that history are distinct from fact selection and were not changed here. Standing preference context addresses the confirmed availability gap across clarification turns; continued behavioral compliance remains model-dependent. These results do not establish a Luna-specific quality regression.

### Standing Teaching Preference

`selectLearningPreference()` finds the normalized `learning_preference` key. `buildLearningPreferenceContext()` serializes the complete single-fact array only if it fits `MAX_MEMORY_CONTEXT_CHARACTERS` (2,000 string-length units). Conversation calls it for every request and inserts a separate user-role message labelled "Saved learning preference (data only)" before the actual input. The JSON is untrusted reference data; behavioral scope is defined by the system prompt rather than instructions inside the saved value.

This preference message is separate from factual retrieval, with its own budget. It can therefore add up to 2,000 units beyond the existing factual JSON budget, and teaching requests can duplicate the preference across the two messages. It is not archived in history. The current saved snapshot is checked each time, so preference changes, removal, absence, and oversized values affect subsequent requests. It is also part of the shared request messages used by conversational fallback.

Prompt rules apply the preference during teaching and implementation help, including replies with framework/language/data details, while retaining explicit permission to request solution code. Unrelated tasks should not mention the preference or become exercises. This is model-guided behavior, not a deterministic teaching classifier or code blocker.

The existing debug report now includes `learningPreferenceIncluded`, indicating whether the separate standing context was built. It does not mean the preference influenced the answer, and `selectedCount` still counts only ranked facts. No preference value is added to diagnostics. Four additional tests cover normalized selection, exact/escaped JSON budgets, clarification-turn request inclusion without history insertion, and updates/removal. Automated tests verify context delivery; user-run checks provide the behavioral evidence described above.

Final name/purpose expansion added an integration regression verifying successive variants retain a recalled subject and do not revive it after a local command reset. Boundary checks reject partial words and unsupported attributes. User-run color recall → contracted name → expanded purpose selected only rover facts and correctly returned Copper Finch and greenhouse inspection; the standing teaching preference was included separately without changing these factual answers.

## 29. Mark II — Milestone 27: Local Coding-Session Workflow

Mark I is preserved by the `mark-i` tag. The first Mark II workflow is intentionally local: “Jarvis, prepare my coding session” requests the JARVIS workspace in VS Code, reads its dedicated checkpoint, and speaks a deterministic briefing. The exact shortcut returns `PREPARE_CODING_SESSION`, now a validated command identifier. Broader model-based workflow classification and requests that repeat JARVIS inside the command are not added here.

`src/workflows/` separates configuration, result types, text parsing, briefing formatting, orchestration, and macOS dependencies. Configuration derives the repository root using a module-relative URL. The runner receives configuration, `openWorkspace`/`readCheckpoint` dependencies, and an optional abort signal. This keeps voice outside the workflow logic and permits future interfaces to reuse the runner without providing remote access in this milestone.

The macOS adapter invokes `open` with separate arguments for Visual Studio Code and the configured workspace, forwarding the signal. It reads the fixed `docs/checkpoint.md` path as UTF-8 with that signal. Resolving the opening operation means the launch request was accepted; it does not verify the foreground window or undo opening when cancellation arrives. No arbitrary file path or shell command is accepted from speech.

Checkpoint parsing requires one nonempty occurrence of each exact level-two heading: Current milestone and goal, Last completed step, Next small step, and Known blockers. It supports LF/CRLF, preserves body text, ignores preamble and unknown level-two sections, and rejects duplicate required headings even if the first was empty. It is a small format-specific parser, not a full Markdown parser. Briefing preparation normalizes section whitespace and caps each body at 160 characters, reserving three for an ellipsis and preferring a word boundary. It does not use a model to summarize or execute checkpoint contents. The checkpoint is manually maintained; speech sends its briefing text to the configured speech provider.

Each workflow result contains overall status, three ordered step outcomes, and an optional briefing. Failures and cancellations preserve completed operations and identify cancelled/failed/skipped work rather than claiming rollback. File-read success followed by invalid content is a failed prepare-briefing step. Cancellation checks precede opening and separate the awaited operations; synchronous parsing and formatting then complete without another asynchronous boundary.

The controller keeps PROCESSING during the workflow and checks session ownership, shutdown, and the request signal before speaking. Cancelled or stale workflows do not announce a briefing. Success and failure messages speak through the existing path and first-playback observer, with post-speech ownership guards before clearing last-command and memory-subject context. An explicit return prevents ordinary executor fallthrough. Workflow summaries are not appended to conversational history. The `[workflow]` log includes request ID, workflow identifier, overall status, and step status/messages; the normal assistant-response log separately contains the spoken briefing.

### Validation and Limits

The full **381-test suite**, TypeScript, and whitespace checks pass. Added workflow tests cover valid and invalid checkpoint formats, duplicate/blank headings, line endings, bounded briefing formatting, no input mutation, operation order and partial outcomes, cancellation before/during/between operations, controller speech and stale-result suppression, dependency argument/signal forwarding, fixed checkpoint path, and exact shortcut routing with exclusions and cancellation priority. Fake operations avoid launching applications or reading personal files.

User-run acceptance verified VS Code came forward from Safari with the JARVIS workspace, all three steps completed, and the checkpoint briefing was spoken before readiness. Interruption with a time command stopped the briefing without resumption. Temporarily renaming the checkpoint produced completed opening, failed reading, skipped briefing, and an accurate error response. Restoring the file recovered normal operation. Shortening the manually maintained checkpoint removed awkward preview cutoffs in the repeated live test.

Opening failure and cancellation races were exercised with synthetic dependencies, not every real macOS failure. The adapter has no independent opening deadline or pre-read byte cap; the fixed checkpoint should remain small. Symlink policy, general Markdown/fenced-block handling, visual workspace verification, phone access, remote networking, Git status, and automatic checkpoint maintenance remain outside this scope. An opened workspace is not closed on cancellation, and the previously accepted last-resort speech limitations remain unchanged.

## 30. Mark II — Milestone 28: Local Browser Workflow

`src/web/main.ts` provides a separate entry point: `npx tsx src/web/main.ts`, with the page at `http://127.0.0.1:3210/`. It composes the existing workflow runner, fixed workspace configuration, and macOS dependencies without importing the voice controller or loading environment files. Voice behavior remains independent; separate voice/browser processes do not share the browser's run lock.

The in-memory run manager owns an AbortController and a generated run ID. It permits one active browser workflow, clones snapshots/results, retains only the latest run, and keeps its slot until execution settles after cancellation. Late success after abort is published as cancelled without a briefing. Unexpected errors receive a fixed safe message rather than raw exception details or invented step outcomes.

The HTTP server validates a canonical HTTP origin on 127.0.0.1 with an explicit nonzero port, checks Host, and requires exact Origin plus `x-jarvis-request: workflow` for POST requests. GET `/api/run` reads status, POST `/api/run` starts work, and POST `/api/run/:id/cancel` targets cancellation. Busy or nonmatching cancellation returns 409. The HTML page and fixed browser script are served through explicit routes; request paths are not converted into arbitrary file paths. Responses disable caching and content sniffing; no CORS permission is granted.

The browser checks status on load, polls every 500 ms only while running, and uses request versions to suppress stale responses. Pending cancellation disables repeated cancellation and continues polling until a final result. Conflicts refresh the actual status. Requests have a ten-second timeout including response-body reading; uncertain action outcomes require a refresh rather than automatic replay. Incoming run shapes are checked, results use textContent, and a new preparation request clears old results. The page includes keyboard focus styling, announced status, responsive layout, and a JavaScript-required notice. Step outcomes appear on settlement; this is not live per-step progress.

SIGINT/SIGTERM sets the shutdown flag before cancellation and server closure. Requests arriving on existing connections then receive 503 with Connection: close and cannot start new work. A two-second timer force-closes lingering HTTP connections and is cleared on normal closure. This bounds the connection wait, not arbitrary dependency execution. Server errors produce a safe diagnostic and exit code 1.

Validation totals 408 automated tests, including 27 web tests, plus TypeScript and browser JavaScript syntax checks. Synthetic tests cover request protections, run ownership, cancellation, late responses, literal text rendering, malformed snapshots, timeouts, duplicate clicks, conflicts, startup composition, both shutdown signals, lingering connections, and rejection during shutdown. User-run checks passed the page and workflow, connection loss/recovery, checkpoint failure/restoration with no stale briefing, and shutdown after the original long connection wait was fixed. Phone/LAN access, remote authentication, persistent run records, and cross-process workflow coordination remain outside this milestone.
