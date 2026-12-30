# JARVIS AI Assistant

**Default browser UI:** Workspace and Celtics Studio now use React + TypeScript at the existing JARVIS/Tailscale URL. Run `npm start` as usual; it builds the frontend before starting JARVIS. The optional `npm run preview:ui` serves a separate fixture-only preview on port 4321. See [UI behavior and test coverage](docs/react-browser-redesign.md).

A voice-enabled AI desktop assistant built with **TypeScript** and **Node.js** for macOS, using **OpenAI** for primary language-model requests and **Ollama** for local fallback.

Inspired by Tony Stark's J.A.R.V.I.S. from the Iron Man films, this project aims to develop an intelligent, conversational assistant capable of understanding natural language, responding through speech, interacting with the operating system, and eventually integrating with physical hardware.

## Overview

JARVIS is a personal software engineering and artificial intelligence project focused on building a modular, extensible desktop assistant.

JARVIS combines cloud-based language-model requests with local speech processing and local history/fact storage. OpenAI receives the context needed for classification and conversation; Ollama provides fallback inference for supported temporary failures.

The long-term goal is to develop an increasingly autonomous assistant with contextual memory, advanced computer interaction, hardware integration, and eventually a custom-trained AI model.

## Features

### Implemented

- **AI Conversations:** Generate responses with OpenAI `gpt-6-luna`, with local Ollama `qwen3:1.7b` fallback for connection failures, rate limits, and server errors.
- **Voice Activation:** Begin requests with “Jarvis,” “Hey Jarvis,” or “Hi Jarvis,” detected through local Whisper transcription.
- **Terminal Feedback:** Display listening states, transcriptions, responses, and errors in the terminal.
- **Text-to-Speech:** Use ElevenLabs `eleven_v4` for primary speech. Native conversational playback streams 24 kHz PCM as it arrives; local-command replies and file-only backends use WAV playback. Kokoro remains a local fallback before playback starts, with `say` available on supported WAV failure paths.
- **Voice Interruption:** Detect the wake word during model processing or speech to cancel the pending interaction and begin a new request. “Jarvis, stop” cancels without requesting a replacement answer.
- **Request Cancellation:** Share a per-command abort signal across primary and fallback model requests, cancelling obsolete work on session invalidation or shutdown without cancellation error speech.
- **Speech Recording:** Capture microphone input through native VoiceProcessingIO and stream 16 kHz mono Int16 PCM to TypeScript, with SoX available as a manual fallback.
- **Speech Recognition:** Transcribe recorded audio using Whisper.
- **Faster First Speech:** Stream OpenAI text into complete spoken sentences, use low reasoning effort, and report first-text and first-playback timings. Command-end silence is currently 720 ms.
- **Voice Activity Detection (VAD):** Detect speech and silence with WebRTC VAD and use listening timeouts to process requests.
- **Intent Classification:** Route exact common commands and eligible explanation, teaching, and general-question requests locally before using OpenAI with Ollama fallback for other wording, retaining validation and limited previous-command context.
- **macOS Integration:** Open Safari, Chrome, Visual Studio Code, and Finder. Retrieve the current time, date, and battery status.
- **Coding-Session Workflow:** Say “Jarvis, prepare my coding session” to request the JARVIS workspace in VS Code and hear a bounded briefing from `docs/checkpoint.md`, with step outcomes and cancellation.
- **Celtics Draft Workflow:** Request a verified final-score draft by voice or browser, then review its factual caption and ESPN source on Mac or private iPhone access. Create or reuse a tracked Canva copy from the Mac, download its game data, and fill/review it through the Canva editor app. No publishing.
- **Gameday Posts:** Verify the next Celtics matchup, browse @celtics photos from the last verified meeting with that opponent or upload one, and prepare the original Canva Gameday artwork as a 1080 × 1350 PNG. Separate review/approval and manual export; TV information is caption-only. See [Gameday flow and checks](docs/celtics-gameday.md).
- **Music Commands:** Open a configured study playlist in Chrome and pause or resume Apple Music when explicitly named.
- **Conversation History:** Save completed conversational exchanges locally and restore recent context across restarts, with session-only mode and an explicit history-clearing command.
- **Explicit Long-Term Memory:** Remember, update, recall, list, and forget named facts in a separate local memory file, with validated commands and serialized updates.
- **Memory-Aware Conversations:** Supply a bounded selection of relevant saved facts per conversational request, including learning preferences for recognized teaching requests.
- **Assistant Personality:** Custom system instructions define JARVIS's conversational behavior.
- **Error Handling:** Handle model execution failures and other runtime errors.

### In Development

- **Wake-Word Reliability:** Improve activation accuracy and handling of requests that repeat the assistant’s name.
- **Voice Session Recovery:** Improve microphone failure cleanup, worker shutdown, and speech fallback behavior.
- **Command Reliability:** Refine intent classification and contextual follow-up handling.
- **Speech Latency:** Improve response times and interruption handling.
- **Echo Processing:** Quantitatively measure echo suppression across playback volumes and listening environments.

### Planned

- Broader semantic retrieval of saved facts beyond keyword matching.
- Context-aware interactions and improved reasoning.
- Expanded macOS automation.
- Hardware integration using Arduino.
- Visual interfaces and real-time system monitoring.
- Custom AI model training and fine-tuning.
- More natural, low-latency voice conversations.

## Tech Stack

| Technology   | Purpose                             |
| ------------ | ----------------------------------- |
| TypeScript   | Primary programming language        |
| Node.js      | Application runtime                 |
| OpenAI / GPT-6.1 Terra | Primary intent classification and conversation |
| Ollama / Qwen | Local fallback classification and conversation |
| Whisper.cpp  | Speech-to-text transcription        |
| Swift / VoiceProcessingIO | Native microphone capture, speech playback, and voice processing |
| SoX          | Fallback microphone capture and resampling |
| Kokoro / ONNX | Local speech synthesis in a worker thread |
| ElevenLabs / V4 | Primary speech synthesis with streamed PCM output |
| macOS `afplay` / `say` | Fallback audio playback and speech |
| macOS utilities / AppleScript | Application, battery, and Music controls |
| WebRTC VAD   | Voice activity detection            |
| Git & GitHub | Version control                     |

## Getting Started

### Prerequisites

- macOS
- Node.js and npm
- Swift toolchain with the `Synchronization` module (used by the native audio backend)
- OpenAI API access to `gpt-6-luna` for conversation and `gpt-6.1-terra` for classification
- Ollama and its downloaded model for local fallback
- SoX
- Whisper.cpp
- A working microphone with access granted to the terminal or IDE
- Internet access for OpenAI and ElevenLabs requests and initial model downloads

### Installation

**1. Clone the repository**

```bash
git clone https://github.com/duzinhoml/jarvis-ai-assistant.git
cd jarvis-ai-assistant
```

**2. Install dependencies**

```bash
npm install
```

**3. Install and configure Ollama**

Download Ollama from [ollama.com](https://ollama.com).

Ensure Ollama is running at `http://localhost:11434`, then pull the fallback model for conversations and intent classification:

```bash
ollama pull qwen3:1.7b
```

Ollama is not required for successful primary OpenAI requests. It must be running for local fallback; if both providers fail, JARVIS reports failure instead of executing an unclassified command.

**4. Install audio dependencies**

Using Homebrew:

```bash
brew install sox whisper-cpp
```

Download the Whisper English base model and place it at `models/ggml-base.en.bin`. Ensure `swift`, `sox`, and `whisper-cli` are available on your `PATH`.

**5. Configure the application**

Ensure executable paths and model locations match your system. Configure `OPENAI_API_KEY` privately for the primary language-model requests. Startup uses Node's `loadEnvFile` before launching the controller; run from the project root with the expected local configuration file available. Never put credential values in source code, logs, or commits.

Configure `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` privately for primary speech. The active speech path uses `eleven_v4` and `pcm_24000`. Kokoro downloads its model on first use and uses the `bm_daniel` voice. Missing or failed ElevenLabs access can fall back to Kokoro before playback starts.

Customize the assistant personality in `src/conversation/prompt.ts`, the study playlist in `src/commands/executor.ts`, and Kokoro settings in `src/tts/kokoroWorker.ts`.

**6. Run JARVIS**

From the project root, start the workflow service and voice together:

```bash
npm start
```

For private iPhone access through your existing Tailscale Serve setup, pass the exact HTTPS origin without a trailing slash:

```bash
npm start -- https://YOUR-MAC.YOUR-NETWORK.ts.net
```

Tailscale Serve is managed separately. For standalone voice only, `npx tsx src/main.ts` remains available; voice Prepare requires a running workflow service. Type checking is a separate check: `npx tsc --noEmit`.

Native audio is selected by default. Wait for **“Voice processing enabled…”** before speaking; “Initializing J.A.R.V.I.S...” only indicates that startup has begun.

To use SoX capture with `afplay` playback instead:

```bash
JARVIS_AUDIO_SOURCE=sox npx tsx src/main.ts
```

This selects the fallback for that invocation; it is not an automatic failover. Keep running from the project root so the native source, models, and worker paths resolve correctly.

Compile before the first run and after changes to the Kokoro worker: the application loads the worker from `dist/tts/kokoroWorker.js`.

Say “Jarvis” followed by a request, such as “Jarvis, open Safari” or “Jarvis, what time is it?” Say “Jarvis, stop” to interrupt processing or speech. Press **Ctrl+C** to request shutdown.

Conversation history persists by default in `data/conversation-history.json`, which is excluded from Git. Only completed conversational exchanges are saved; interrupted responses and local-command exchanges are not. Saved turns contain the user message, assistant response, and an ISO completion timestamp. The current system prompt is applied at startup rather than stored in that file.

To start with empty conversational context and disable history-file reads and writes for one session:

```bash
JARVIS_HISTORY_ENABLED=false npx tsx src/main.ts
```

Only the exact value `false` disables persistence. Session-only mode still remembers exchanges until the process exits, subject to the context limits below.

Say **“Jarvis, clear my conversation history”** to reset current context and attempt to persist empty history. The system prompt is preserved. In session-only mode, or if persistence was disabled after an error, this clears conversational context without changing saved history; the spoken response distinguishes that outcome from a confirmed full clear. Clearing conversation history does not clear the separate long-term fact store or independently created backup copies.

The model receives at most the **10 most recent completed turns**, trimmed further to **6,000 JavaScript string-length units** of historical message text. Complete oldest pairs are removed first. These limits apply at startup and during the session; the saved archive retains all completed turns until explicitly cleared. The system prompt and current request are outside the historical-text budget, which is not a model-token limit.

If a history file is missing, JARVIS starts with empty history. If loading or saving fails, it reports the error and disables persistence for that session. A failed load is not automatically overwritten with empty history.

**Saved facts and preferences**

Explicitly remembered facts are stored separately in `data/memory.json`, also excluded from Git. Each fact has a string key and value. Keys are trimmed and lowercased; remembering the same normalized key updates its value instead of creating a duplicate.

| Action | Example spoken request |
| ------ | ---------------------- |
| Remember | “Jarvis, remember that my favorite color is blue.” |
| Update | “Jarvis, update my favorite color to green.” |
| Recall | “Jarvis, what is my favorite color?” |
| Review | “Jarvis, what do you remember about me?” |
| Forget one fact | “Jarvis, forget my favorite color.” |

Use one action per request. Remember/update requests currently require a prefix of `remember`, `save`, `store`, or `update`, optionally preceded by `please`. Forget requests require `forget` or `please forget`. These code checks filter model-selected write/delete actions; an ordinary statement such as “My favorite color is blue” does not pass the remember guard.

Four complete review phrases route directly to listing without a model request: “What do you remember about me?”, “What have you saved about me?”, “List my saved facts”, and “Show my saved facts”. Matching ignores capitalization and trailing sentence punctuation. If the model returns `NONE`, personal-fact questions beginning “What is my…” or “What's my…” have a literal-key recall fallback, including when memory is empty. Recognized local commands retain their existing route.

Fact storage is independent of `JARVIS_HISTORY_ENABLED=false`. That setting disables conversation-history reads/writes, not explicit memory. Forgetting a fact removes it from `memory.json`; it does not remove copies in conversation history or manual backups. To remove both forms of retained information, use the corresponding fact-forgetting and conversation-history-clearing actions.

A missing memory file starts an empty fact store. Invalid files disable memory updates for that session without overwriting the rejected file. Failed saves retain the previous active facts and disable further writes. Successful memory changes are acknowledged only after saving. Recall/list use the active fact store; startup warnings report when that store could not be loaded.

Saved facts also inform general conversations. `src/memory/context.ts` compares distinct lowercase ASCII word tokens in fact keys with the current request, ignoring common key words. Retrieval normalizes `colour` and `hue` to `color`, and `favourite` and `preferred` to `favorite`, without changing stored keys or values. Complete consecutive value phrases of 2–6 tokens can also match; single-word and longer values do not qualify. The normalized `learning_preference` key is excluded from value matching and scores 1 for current requests containing `explain`, `teach`, `help me understand`, `walk me through`, or `help me build`, with complete-word matching; otherwise it scores 0.

Independently of factual ranking, a saved `learning_preference` is also supplied as standing teaching-style data on every conversational turn. Its complete single-fact JSON array must fit a separate 2,000-unit string-length budget; oversized preferences are omitted rather than truncated. This request-only message is not saved in conversation history, and each request uses the current preference so updates and removal take effect. Teaching requests can include the preference in both contexts. The system prompt scopes it to teaching/implementation help, including clarification answers: framework and data details are not code attempts or permission for solutions. Explicit solution requests still override the preference; unrelated tasks should not become exercises. This relies on model instruction following, not a deterministic code-output filter.

Supported follow-up prefixes are `what color is it`, `what about its`, `how about its`, `tell me more about it`, `what is its color`, `what's its color`, `what is its name`, `what's its name`, `what is its purpose`, and `what's its purpose`. Tokenization accepts straight or curly apostrophes and the existing color spelling aliases; complete-word boundaries are required. The voice controller maintains a session-only retrieval subject of at most **500 characters**. A successful current conversation establishes a trimmed request as the subject; supported follow-ups preserve it instead of replacing it with another pronoun question. Successful explicit recall establishes the recalled fact's key after speech completes, without adding the recall exchange to conversation history. Other requests do not inherit that context. The actual user message sent to the model is unchanged, and learning-preference detection uses only the current request.

New successful conversational topics replace the subject. Completed local commands, missing recall, other completed memory actions, and history reset clear it. Failed, stale, aborted, or shutdown completions do not establish a new subject. The subject starts empty on each process start and is not restored from saved history. `processMessage` accepts an optional subject argument: a string supplies context, `null` explicitly disables the old-history fallback, and an omitted argument retains the previous latest-user-message behavior for other callers.

Ordinary fact scores are `currentMatches + contextOnlyMatches / (contextOnlyMatches + 1)`. Each distinct meaningful key word contributes once; an eligible complete value match contributes one additional match, counted in the current request or inherited context, never both. Current-question matches take priority over any number of inherited-only matches. Zero-score facts are excluded; positive scores sort highest first, with stored order breaking ties. Scores are recalculated per conversational request and are not saved.

Subject filtering recognizes the attribute tokens `color`, `name`, and `purpose` in the current request. Subject tokens are meaningful key tokens other than these attributes. For each requested attribute with a recognized subject in the retrieval text, selection excludes facts of that attribute with no subject match, unless their eligible complete value phrase appears in the current request. Supported follow-ups can use the bounded previous-request context.

For competing facts sharing a requested attribute, a subject match is also excluded when its matched-token set is a strict subset of another fact's matched-token set, with the same explicit-value exception. For example, a request for a test rover's name matches `test` and `rover` in `test_rover_name`, so a `test_boat_name` match on only `test` is excluded. Distinct matches can coexist for comparisons. This is a lexical heuristic, not general entity resolution; ambiguous requests can retain multiple candidates rather than choosing a subject.

Selection walks that ranking and accepts up to **10 facts** within **2,000 JavaScript string-length units** of serialized JSON. Facts that do not fit are skipped so smaller useful facts can still be selected, including beyond the first ten candidates. The full store is unchanged. JSON escaping and punctuation count toward the budget; the wrapper and system prompt do not. This is not a token limit or optimal packing algorithm.

When a current request contains a recognized attribute and a whole-token pronoun (`it`, `its`, `he`, `him`, `his`, `she`, `her`, `hers`, `they`, `them`, `their`, or `theirs`), but no attribute-bearing fact has a subject match in the retrieval text, matching attribute facts are withheld as `unresolved_subject`. Eligible complete values explicitly mentioned in the current request remain allowed. This avoids injecting rover/boat purposes or names after a local command has cleared the subject. It does not infer what a pronoun means or dictate the model's answer; conversation history remains independently available. The pronoun guard does not expand the supported follow-up prefixes.

Retrieval remains lexical: it does not resolve general synonyms or arbitrary ambiguous pronouns. Subject continuity uses the listed follow-up prefixes and a bounded request/key anchor rather than semantic entity tracking; multiple subjects in an anchor can remain ambiguous. Broad shared words may select unrelated facts. Embeddings, general semantic retrieval, and automatic fact extraction are future work.

The selected snapshot is wrapped as untrusted reference data in a request-only message before the user's actual request. It is not appended to conversation history. Current requests override stored preferences; updates and forgetting affect subsequent snapshots. Completed answers can still mention facts and remain in history until cleared. Prompt boundaries reduce instruction confusion but do not guarantee resistance to arbitrary embedded instructions. Semantic key matching and command-payload extraction remain model-dependent.

Optional retrieval diagnostics are enabled only by `JARVIS_MEMORY_DEBUG=true`. For example, start with `JARVIS_HISTORY_ENABLED=false JARVIS_MEMORY_DEBUG=true npx tsx src/main.ts`. Each conversational retrieval logs `[memory-retrieval]` with `selectedCount`, a `learningPreferenceIncluded` boolean for the separate standing preference, and decisions containing only the fact key, score, and reason: `selected`, `no_match`, `subject_mismatch`, `weaker_subject_match`, `fact_limit`, `character_budget`, or `unresolved_subject`. Fact values and request text are not included in this report; keys themselves can still contain personal information. Diagnostics are disabled by default and do not cover explicit recall/list command branches. The report follows processing order rather than original fact order.

Retrieval explicitly normalizes `rovers` to `rover` and `boats` to `boat` to handle observed plural/possessive transcription variants. This is not general stemming. Subject filtering also compares candidates across recognized attributes, even when those attributes were not requested. A fact with a recognized attribute is excluded when its matched subject tokens are a strict subset of a candidate's match and some of its own subject tokens remain unmatched, unless its eligible complete value is explicitly mentioned. This excludes a boat-purpose match on only `test` when the request clearly matches `test rover`, while retaining the rover's related attributes. The cross-attribute rule preserves fully matched shorter subjects; the earlier requested-attribute rule still applies separately. Unsupported attributes, equal or ambiguous matches, and general semantic subject resolution remain outside this heuristic.

Apple Music controls require an explicit target, such as “Jarvis, pause Apple Music.” They do not control the YouTube study playlist or other players.

To check types without compiling, run `npx tsc --noEmit`. Run `npm test` for **722 isolated regression tests** covering direct routing, memory retrieval, model cancellation and streaming, speech routing/replay, PCM packets, native acknowledgments/controller behavior, latency logs, WAV headers, and audio cleanup. The script runs `tsx --test src/tests/*.ts`; helpers are under `src/tests/helpers/`. These tests use synthetic data and substituted providers without reading saved memory, loading real credentials, starting audio, or making model requests. Temporary forced-provider throws must be removed for primary-path tests to run as intended. The native helper also provides offline self-tests that do not start microphone capture or speaker playback:

```bash
swift native/audio/main.swift --test-streaming-buffer
swift native/audio/main.swift --test-converter
swift native/audio/main.swift --test-playback
```

### Prepare a Coding Session (Milestone 27)

Start the workflow web service first, then say **“Jarvis, prepare my coding session.”** The exact command requests the shared local service without a model request; voice no longer executes the workflow independently. It asks macOS to open the configured JARVIS repository in Visual Studio Code, reads only `docs/checkpoint.md` within that workspace, and builds a deterministic briefing. Speech uses the existing provider and fallback path; the command is not entirely offline when primary speech is used.

The workspace is derived from the workflow module's location, not spoken input or the launch directory. The checkpoint is manually maintained and must contain exactly one nonempty section for each heading: `Current milestone and goal`, `Last completed step`, `Next small step`, and `Known blockers`, all introduced with `## `. Other level-two sections are ignored. Missing, blank, or duplicate required sections prevent a briefing. File contents are treated as text, not executed or sent to a language model by the workflow. The briefing is sent to the configured speech provider as usual.

Each section is whitespace-normalized and capped at 160 characters, including `...` when shortened. Keep checkpoint entries concise to avoid cutoffs. The browser exposes step outcomes. Voice logs `[workflow-client]` with the client outcome and, for a finished run, its ID; the assistant-response log contains the spoken response. Opening success means macOS accepted the request, not that JARVIS visually verified the window. A read or briefing failure preserves earlier completed steps and stops later work. Interruption stops remaining steps or speech but does not undo an already-opened workspace.

The runner and injected dependencies are independent of voice input. Milestone 27 introduced the local voice workflow; Milestone 29 added private phone access, and Milestone 30 adds the Git-status briefing described below. Automatic checkpoint updates, arbitrary command execution, and code editing remain outside this workflow. The checkpoint parser and reader do not impose a separate file-size limit or resolve arbitrary Markdown semantics; use the designated small checkpoint file. Opening uses the existing macOS application mechanism and has no independent execution deadline beyond cancellation.

### Local Browser Workflow (Milestone 28)

From the JARVIS directory, run `npx tsx src/web/main.ts`, then open **http://127.0.0.1:3210/**. This separate entry point starts the local workflow interface without voice capture, speech providers, or model requests. It loads the optional project-root `.env` file for Canva configuration at runtime. Click **Prepare coding session** to reuse the existing workflow, view step outcomes, and read the checkpoint briefing. Opening the page only checks status; it does not start work.

The server binds to `127.0.0.1`. It checks the configured Host, and action requests require the exact Origin and workflow request header. No CORS access is enabled. Milestone 29 adds optional private phone access through Tailscale Serve, described below.

One workflow may run at a time. The browser polls while running and distinguishes a cancellation request from confirmed cancellation. Cancelling does not undo an accepted workspace-opening request. The page renders checkpoint content as text and clears old results on a new preparation request. Step outcomes become available when the workflow settles, rather than streaming live progress.

Browser requests have a ten-second timeout. Lost responses disable actions and ask you to refresh to check status; actions are never automatically retried. The page displays the latest run; the service retains up to 20 runs in memory for ID-specific lookup. Server restart clears those records. Ctrl+C or SIGTERM blocks further requests, requests cancellation of active work, and closes HTTP connections with a two-second grace period. This connection grace period is not a deadline for noncooperative workflow dependencies.

Milestone 28 validation includes browser, API, run-manager, and startup/shutdown tests. At that milestone's completion, the full suite contained **408 isolated regression tests**. User-run checks passed page loading, preparation, connection recovery, missing-checkpoint failure/restoration, and prompt shutdown. Cancellation races and lingering connections are also covered with synthetic tests.

### Private iPhone Access (Milestone 29)

Install Tailscale on the Mac and iPhone and connect both to the same private network. Before enabling Serve, restrict the Tailscale grant to the iPhone's Tailscale address as source, the Mac's Tailscale address as destination, and `tcp:443` as the allowed traffic. Replace the default allow-all grant; adding a narrow grant does not override a broader one. Policy tests should accept iPhone-to-Mac TCP 443 and deny direct TCP 3210. Maintain this policy in Tailscale, with your actual device addresses, rather than committing personal network configuration here.

On the Mac, configure a private background HTTPS proxy:

```sh
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --bg --https=443 http://127.0.0.1:3210
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve status
```

Complete any Tailscale HTTPS setup prompt. Enable HTTPS only; keep Funnel disabled. Confirm the status shows a tailnet-only proxy to the local port. Background Serve persists independently of the terminal and can resume after restarts. To disable the HTTPS listener later:

```sh
/Applications/Tailscale.app/Contents/MacOS/Tailscale serve --https=443 off
```

Start the JARVIS web server from the repository directory, replacing the example with the exact HTTPS origin displayed by Serve, without a trailing slash:

```sh
npx tsx src/web/main.ts https://YOUR-MAC.YOUR-NETWORK.ts.net
```

With Tailscale connected on the iPhone, open that HTTPS address in Safari. `127.0.0.1` on the phone refers to the phone itself. Prepare opens the workspace on the Mac and shows outcomes and the briefing on the phone. The Mac must be awake and online, and its JARVIS web server must be running. To check connectivity without starting work, open the private address followed by `/api/run`.

Without the optional origin argument, the web server remains local-only. With it, the server accepts its fixed local origin plus that one canonical HTTPS `.ts.net` origin on the default port; POST Origin must match the configured Host entry. Forwarded headers do not expand the allowlist. The server still listens only on `127.0.0.1`, and local browser access continues to work.

Authentication and device access restrictions are provided by Tailscale and the saved network policy. Host/Origin checks and the static workflow header protect browser requests; they are not application login credentials. This assumes trusted local software on the Mac and no public proxy/Funnel. There is no separate application login, phone voice mode, automatic Mac wake, or automatic JARVIS startup. Milestone 31 routes voice and browser workflows through one shared service. For combined voice and private browser use, run `npm start -- https://YOUR-MAC.YOUR-NETWORK.ts.net`. The standalone voice command remains available; Prepare requires the web server, while ordinary voice commands remain independent.

User-run checks passed preparation from the iPhone over Wi-Fi and cellular, disconnected-Tailscale denial and reconnection, and JARVIS-server-unavailable reporting/recovery. Tailscale policy tests passed for the intended HTTPS allowance and backend-port denial. Rejection of a third authenticated device was not live-tested. At Milestone 29 completion, the automated suite contained **414 tests**, with remote-origin validation, exact Host/Origin pairing, local compatibility, remote cancellation/shutdown, and optional startup configuration covered using synthetic addresses. No real account or device configuration is read by those tests.

### Git Status in the Coding-Session Briefing (Milestone 30)

Prepare now has four steps: open the workspace, read the checkpoint, read Git status, and prepare the combined briefing. Existing voice, local browser, and private iPhone entry points use the same runner. Git branch and staged/unstaged/untracked counts appear before the checkpoint sections, including the next small step. The browser labels the added step **Read Git status**. No new launch command or phone configuration is required.

The Git adapter runs the fixed command `git --no-optional-locks status --porcelain=v2 --branch -z --untracked-files=all` in the configured workspace using separate process arguments, a five-second timeout, a one-MiB output limit, and the workflow's cancellation signal. It does not stage, commit, fetch, pull, push, or change the branch. `--no-optional-locks` disables Git's optional index-refresh write. Cancellation and process failures propagate to the runner; raw process errors and Git output are not included in workflow diagnostics or spoken responses.

The separate parser reads NUL-separated porcelain-v2 records. It requires branch information, represents detached HEAD as a null branch, counts both sides of a staged/unstaged change independently, and consumes a rename/copy's original path without counting it as another file. Untracked files are counted individually; ignored entries, if supplied, are skipped. A file with staged changes and further edits contributes to both staged and unstaged counts, so those numbers are not a unique-file total. Submodule entries represent the submodule path, not a recursive count of its files. The briefing includes no Git filenames, hashes, diffs, or file contents; long branch labels use the existing 160-character section limit.

Git errors, malformed/truncated output, and unsupported records such as merge conflicts fail the Git step and skip briefing preparation. They never substitute zero counts or claim a clean repository. Earlier completed steps remain visible, and cancellation does not undo an accepted workspace opening. Cancellation before or during Git reading suppresses the combined briefing, even if the reader returns successfully after abort. Valid Git output followed by an invalid checkpoint fails briefing preparation while retaining the completed Git step.

Validation: **430 automated tests**, TypeScript, JavaScript syntax, and whitespace checks. Git tests use synthetic status output and substituted process execution rather than reading the user's working tree or running Git against it. User-run checks passed four-step results and branch/count comparison in the browser, private iPhone display, the spoken combined briefing and return to readiness, and interruption by a replacement time command without resuming the old briefing. Git process failure, invalid/conflicted output, and cancellation races were tested synthetically. Git status is a snapshot; it is refreshed on the next explicit Prepare request rather than continuously monitored.

### Shared Workflow Ownership (Milestone 31)

The web server is the single owner of coding-session execution for voice, local browser, and private iPhone requests. Start `npx tsx src/web/main.ts` for local-only use, or include the exact private HTTPS origin as described below. In another terminal, start voice with `npx tsx src/main.ts`. The web server must be running for voice Prepare; an unavailable service produces a clear response and never triggers independent execution. Ordinary voice commands continue working without it. Neither standalone entry point automatically starts the other; `npm start` now coordinates both as described below.

The voice client always talks to `http://127.0.0.1:3210`, regardless of the phone URL. It checks availability and refuses an already-running workflow. The status response includes a non-secret service-instance ID and admission sequence. Voice generates its own run UUID before sending POST and includes all three identifiers in validated admission headers. The server's single active slot resolves races between preflight and admission. Browser requests remain compatible without these optional headers.

A repeated admission ID returns its retained run instead of executing again. Every accepted start, including browser starts, consumes the current admission sequence. A stale sequence cannot create a new run after its original result has been evicted. Service-instance IDs change on restart; old-instance starts, lookups, and cancellations are rejected with 412 rather than being applied to the new service. These identifiers control request identity and replay safety; they are not authentication secrets. Existing Host/Origin, workflow-header, loopback, and Tailscale access controls remain required.

If the POST acknowledgment is lost or malformed, voice looks up its preassigned ID with the expected service-instance ID. A recovered run is monitored normally without replaying POST. If recovery cannot establish the result, it attempts cancellation using the original admission identifiers. Cancellation that arrives before a delayed start consumes its admission slot and records a cancelled outcome, preventing that start from executing later. A missing older slot is already invalid; cleanup never cancels a newer browser run. Cancellation rejection or service unavailability remains unconfirmed.

Voice tracks only its own run through GET `/api/run/:id`, never substituting a newer current result. The browser's latest-run view can display and cancel voice-started work. The manager retains at most 20 in-memory runs, including active and cancelled-before-start records, and returns cloned snapshots. Older settled records are evicted without evicting active work. Missing or evicted results return 404; restart clears all records. This is not persistent history. The execution slot is released when the workflow settles, not when voice finishes speaking, so interruption of an already-completed briefing leaves its browser result intact.

Availability, admission, recovery, polling requests, and cancellation requests have five-second timeouts. Monitoring has a separate 30-second limit with 250 ms pauses. Response envelopes, IDs, statuses, steps, and briefings are validated. Admission and cleanup have independent timeout signals so caller interruption does not prevent identifying or cancelling its request. A cancellation acknowledgment means the request was accepted or its admission can no longer execute; it does not assert that active execution has already stopped. The manager retains its active slot until settlement. A monitoring deadline requests cancellation but returns an unconfirmed outcome rather than claiming success.

The client distinguishes busy, unavailable-before-admission, cancelled, finished, and unconfirmed outcomes. It does not automatically retry start POST or fall back to a local runner. Full loss of connectivity, forced process termination, server restart, or expired result history can still prevent confirmation or cleanup. Check the workflow page before trying again. Persistence and recovery across restarts are outside this milestone; stale-request fencing prevents automatic re-execution after restart but does not restore old outcomes.

Validation: **476 automated tests** plus TypeScript, JavaScript syntax, and whitespace checks. Simulated integration tests connect the production client, server handler, and manager to verify mutual exclusion in both directions, atomic admission, owned cancellation, browser cancellation observed by voice, correct retrieval after a newer run, lost-acknowledgment recovery without duplicate execution, and cancellation racing a delayed start. Unit tests also cover replay safety after completion and eviction, stale-instance rejection, bounded cancellation records, invalid headers, malformed snapshots, deadlines, voice responses, and stale-session silence. Tests use no real services, sockets, providers, or external processes.

User-run checks passed voice execution visible as the same browser run, service-unavailable reporting with no VS Code opening, continued ordinary time commands, restart recovery, and interruption of the spoken briefing without resumption. The observed run had completed before speech was interrupted, which is expected. Lost responses and execution races were simulated deterministically rather than produced on the live Mac. Automatic startup, persistent history, authentication changes, and general coordination of non-workflow commands remain outside this milestone.

### Coordinated Startup and Shutdown (Milestone 32)

`npm start` launches the workflow service first and starts voice only after that child reports it is listening. The optional private HTTPS origin is forwarded to the workflow service. Child working directories are anchored to the project root. Voice initialization is reported separately from native microphone readiness; wait for “Voice processing enabled…” before speaking.

Ctrl+C or SIGTERM requests shutdown of both owned macOS process groups. Startup failure or an unexpected service exit also stops the other owned service. Workflow readiness has a 10-second deadline and voice initialization a 30-second deadline. Shutdown allows eight seconds before forcing owned groups to stop, followed by a final two-second cleanup bound. Forced shutdown records a failing exit status; “JARVIS stopped” confirms cleanup, not necessarily a graceful exit. The launcher does not adopt an existing service, stop a foreign server occupying port 3210, or manage Tailscale Serve.

Validation: **494 automated tests**, TypeScript, browser JavaScript syntax, and whitespace checks passed. Simulated launcher and entry-point tests cover readiness ordering, origin forwarding, startup failures/deadlines, unexpected exits, owned-group cleanup, and failure bounds. Native-controller coverage verifies expected streaming shutdown does not emit ordinary stop-failure warnings. User-run checks passed local and private iPhone briefing access, occupied-port isolation, shutdown during processing and speech, restart, and three repeated speaking shutdowns. One earlier speaking shutdown reached the force-stop deadline; its cause remains unconfirmed, and the subsequent three retests were clean. Service-close diagnostics and the bounded force-stop safeguard remain in place.

### Optional Coding-Session Goals (Milestone 33)

The Mac browser and private iPhone page accept an optional session goal before Prepare. For example, “Improve memory retrieval” appears as `Session goal: Improve memory retrieval` above the Git and checkpoint briefing. The goal is plain text: it does not modify the checkpoint, invoke a model, or add workflow actions. Markup is displayed literally through the existing text-only rendering.

Goals are trimmed and limited to 300 characters by JavaScript string length. The server accepts only an optional string `goal` property, with a 2048-byte HTTP body limit; malformed JSON, unknown properties, invalid types, and oversized input are rejected before admission. Empty bodies remain valid for existing voice callers. After body collection, shutdown and admission are checked again before execution.

The manager stores a cloned request per run and supplies a separate clone to its executor. Replaying an admission keeps the original goal; later goal-free requests do not inherit it. Completed briefings survive page refresh while the run remains in the service's bounded in-memory history. Restarting the service clears that history. The input draft remains on the current page after submission or connection failure, but is not saved across page refreshes.

Validation: **515 automated tests**, TypeScript, browser JavaScript syntax, and whitespace checks passed. Added coverage includes parsing and normalization, split UTF-8 body chunks, invalid/oversized/aborted reads, shutdown during collection, goal isolation and replay, snapshot validation, full-length goal briefings, and browser submission. User-run checks passed iPhone goal submission, refresh recovery, blank goals, shared Mac display, subsequent goal-free voice Prepare, and literal markup display on both devices.

### Persistent Coding-Session Handoff (Milestone 34)

The Mac and private iPhone page share one handoff note. Write what you completed, where you stopped, and what to do next, then press **Save handoff note**. Saved content survives page refreshes and JARVIS restarts in `data/coding-session-handoff.json`, covered by the existing `data/` Git ignore rule. Unsaved edits remain drafts and are lost on refresh. Saving replaces the previous note; there is no note history or clear-note button in this milestone.

Content is trimmed, preserves internal line breaks, and is limited to 2000 characters by JavaScript string length. The server generates a canonical ISO timestamp; browsers display it in their device's local date/time format. The handoff routes load and save notes; Milestone 35 adds revision-aware snapshots and required expected revisions. POST `/api/handoff` uses a 16384-byte body limit and the existing Host, Origin, workflow-header, and shutdown protections. Save confirmation appears only after disk storage succeeds. Unconfirmed saves preserve the page draft and do not retry automatically; the saved file may nevertheless have changed if a response was lost.

One shared store serializes saves and makes reads wait for already queued saves. Files are validated, written to a unique temporary file in the destination directory, and renamed into place. Missing storage means no note; malformed content and other read failures remain errors. Each Prepare run loads the latest saved note before workspace actions and includes its complete plain-text content after the optional goal and before Git/checkpoint details. Browser and voice Prepare share this path. A failed note load prevents preparation rather than silently omitting the note. Cancellation during loading prevents subsequent workspace actions.

Validation: **556 automated tests**, TypeScript, browser JavaScript syntax, and whitespace checks passed. Synthetic and temporary-file tests cover validation, timestamps, missing/corrupt storage, replacement cleanup, save ordering/failure recovery, HTTP protections and body limits, browser confirmation/draft preservation, independent startup loading, briefing content, and cancellation during loading. User-run checks passed Mac/iPhone sharing, refresh and restart persistence, note replacement, local timestamp display, voice briefing inclusion, and saved-versus-unsaved behavior. Milestone 35 supersedes the original last-save-wins behavior with stale-edit protection. Automatic summaries and note history remain future work.

### Handoff Stale-Edit Protection (Milestone 35)

Handoff reads return `{ note, revision }`. The revision is a stable SHA-256 fingerprint of the saved content and ISO timestamp; an empty store has a null revision. The existing version-1 storage file is unchanged, and revisions remain stable across service restarts. These fingerprints identify saved state, not authentication credentials.

Saves require `{ content, expectedRevision }`. Missing or malformed revisions are rejected. The shared store reads the current file, compares the expected revision, and writes only on a match, all within the same save queue. Successful saves return HTTP 200 with the new snapshot; conflicts return HTTP 409 with the current snapshot and make no write. The old unguarded store saver has been removed. Existing Host/Origin, workflow-header, request-size, and shutdown checks remain in place.

On conflict, the browser preserves the draft, its original loaded revision, and its displayed timestamp. It shows the latest note as literal text and disables Save. **Use latest saved note** explicitly replaces the draft with that reviewed snapshot and enables editing without sending a save request. Copy any draft text you want to retain before choosing it. If another device saves after the reviewed snapshot was fetched, the next save conflicts again. The page does not merge drafts or force an overwrite automatically. Unconfirmed network responses preserve the draft and do not advance the loaded revision.

Validation: **572 automated tests**, TypeScript, browser JavaScript syntax, and whitespace checks passed. Coverage includes revision stability/validation, required expected revisions, queued competing saves, stale updates, failure recovery, snapshot isolation, HTTP conflicts, browser draft preservation, review without saving, and repeated conflicts. User-run Mac/iPhone checks passed stale-save rejection, preview of the newer note, explicit adoption, subsequent successful saving, repeated conflicts, and voice Prepare using the latest saved note. Protection assumes one shared service/store instance; it does not provide cross-process file locking against independent writers. Note history and automatic merging remain outside this milestone.

### Draft a Celtics Final-Score Post (Milestone 36)

With the normal `npm start` setup running, say **“Jarvis, draft a Celtics final-score post”**, or use **Draft Celtics final-score post** on the workflow page. Review the verified game, caption, and ESPN link there; use the Canva section on the Mac to prepare the scorecard. The Mac must remain awake and the service running; existing private Tailscale phone access uses the same verification page. Opening the page or a saved draft does not start verification.

The workflow selects the latest completed Celtics game within a rolling 30-day lookback and compares ESPN's team schedule with its dated scoreboard. Game ID, start time, home/away teams, final status, and scores must agree. This checks consistency within ESPN, not independent-source corroboration. Source errors, malformed or conflicting data, and missing recent games produce no new draft. The public ESPN endpoints are undocumented and may change; there is no model-generated score fallback.

Each draft contains verified game facts, a factual caption, source URL, and verification timestamp. Saved drafts live in `data/celtics-final-score-drafts.json`, covered by `data/` in Git ignore. Serialized saves deduplicate by provider and game ID across refreshes and restarts. Matching repeats return the original draft without changing its timestamp. Changed source details preserve the old draft and report a conflict. Saved drafts show their original verification time and are not a fresh check. Version-3 storage validates game facts and captions; compatible version-2 records load with their obsolete SVG field discarded, without requiring artwork assets.

The browser displays game facts, captions, and the source link as text; scorecard artwork is handled separately in Canva. Saved entries are available after refresh or restart. The shared service permits one active Celtics run, retains up to 20 run snapshots in memory, and has separate state from the coding-session workflow. Celtics endpoints are GET/POST `/api/celtics/run`, GET `/api/celtics/run/:id`, POST `/api/celtics/run/:id/cancel`, GET `/api/celtics/drafts`, and GET `/api/celtics/drafts/:id`. Existing Host/Origin, workflow-marker, and shutdown protections apply. Start requests carry a UUID in `x-jarvis-run-id`; reusing a retained ID returns that run. Durable game deduplication remains in effect after run history is lost.

The voice client uses the same service, recovers a lost start acknowledgement by reading its own ID without repeating the POST, and polls at 500 ms intervals. HTTP exchanges have five-second timeouts; the polling deadline is 30 seconds, with an in-flight exchange and cancellation acknowledgement potentially extending total wait. Interruption requests cancellation of the owned run and suppresses obsolete speech. Cancellation cannot undo a draft already saved. A late browser cancellation returns 409 when the run has already finished. An uncertain client result asks the user to check the page and saved drafts before retrying. `[celtics-client]` reports voice-client status; `[celtics-draft-failure]` reports fixed error categories and cancellation state without raw errors.

User-run checks passed browser creation/deduplication, saved-draft recovery after restart, Mac/iPhone review, coding-session coexistence, voice drafting, interruption/recovery, and service-unavailable messaging. Disconnect testing failed safely and recovered without restarting once DNS returned; a separate Node probe also reported `ENOTFOUND` during the recovery delay. The browser cancellation attempt returned 409 after completion, so it did not prove accepted cancellation live; automated tests cover that path. This milestone has no watcher, scheduling, notifications, cloud execution, or Instagram publishing.

Final milestone checks passed all 691 automated tests, TypeScript checking, browser JavaScript syntax checking, and Git whitespace checks.

### Celtics Hustle Canva Scorecards (Milestone 37)

The original Canva design is the artwork master. JARVIS creates or reuses a tracked independent copy through Canva MCP without editing its text. Download the selected saved game as JSON and import it in the separate `apps/canva-editor` app inside Canva. That app updates the two layers per score, opponent nickname, and date while leaving FINAL unchanged. Inspect and explicitly fill the copy in Canva, where edits may autosave; review the exported PNG before use. The opponent nameplate remains green. The SVG/PNG renderer is retired; no artwork is redrawn and no photo is fetched.

Configure `CANVA_CLIENT_ID` and `CANVA_CLIENT_SECRET` privately in the project-root `.env` file or launch environment. The workflow service loads that file at startup before creating the Canva service; exported variables take precedence. OAuth sessions are held in memory and require reconnection after restart. Canva controls initially operate only at `http://127.0.0.1:3210` on the Mac. Copy reservations persist in ignored `data/canva-copies.json`; uncertain requests are not retried automatically.

Canva Free supports ordinary editing, but transparent-background export requires a paid plan. Add your own photo in Canva and export the finished composition manually. All completed games use the shared FINAL badge, including overtime; verified OT data and caption labels are retained. User-run editor tests passed correct fields and outline preservation in PNG. Live checks passed tracked-copy reuse, imported fields, PNG outlines, loss ordering, long names, and Mac/iPhone appearance. The post-cleanup restart/import and verified double-overtime export checks also passed. Copy-ready still means a tracked design exists, not that JARVIS received editor-fill or review confirmation. See [Canva setup and acceptance checks](docs/canva.md). Milestone 37 acceptance is complete for this editor-assisted, manual-export scope.

Earlier dependency review reported five high-severity audit entries in the existing Kokoro/Transformers dependency chain, its nested Sharp, tar, and ws. Dependency remediation requires a separate compatibility review; no automatic audit fix was applied. Direct SVG rendering dependencies were removed with that retired workflow.

### Hosted Canva Editor Bundle (Milestone 38)

JARVIS Celtics now runs from a standalone JavaScript bundle uploaded to the existing Canva draft app. Normal scorecard import, fill, and export no longer require the local editor server on port 8080. The user passed reopen, JSON import, inspection/fill, PNG checks, and repeat opening with that server stopped. JARVIS's separate port-3210 service remains necessary for verifying games, tracking copies, and downloading game data.

Build from `apps/canva-editor` using Node 22/24/26 and `npm run build`, then upload `dist/app.js` in the Canva Developer Portal. The explicit frontend build embeds styles/assets, enforces one file below 5 MB, and does not load environment files. Select **JavaScript bundle** under Preview options. Future editor-code changes require rebuilding and re-uploading; `npm start` remains optional for local source development. No public app release or automatic JSON transfer was added. See the [editor setup](apps/canva-editor/README.md).

### Game Photo Backgrounds (Milestone 39)

The Canva editor now previews a selected local JPG/PNG (up to 7 MB) and explicitly uploads/applies it as the page background. It checks the imported game's placeholder or filled scorecard before upload and rechecks the page before changing only its background media. Text effects and foreground artwork remain intact. Live checks passed placement/export, replacing an existing photo, and failed-upload recovery after reconnecting. Thirteen editor tests and TypeScript passed.

Photos are supplied by the user, filters are deferred, crop review and PNG export remain manual. Automatic photo discovery and unattended composition remain future work. Milestone 41 adds finished-post review in JARVIS.

### Finished Post PNG Export (Milestone 40)

JARVIS Celtics can now open Canva's PNG export flow after checking a single filled scorecard and photo background. The exported snapshot is previewed and checked for 1080 × 1350 dimensions before an explicit open/save action becomes available. Live checks passed export, saving, field/crop/outline appearance, and cancellation followed by successful retry. All 20 editor tests, TypeScript, and the bundle build passed.

Canva's dialog still requires confirmation at 1×, and the browser may require saving the opened PNG. The app does not infer download success or approval, send the PNG back to JARVIS, or publish to Instagram. Export again after subsequent design edits.

### Finished Post Review on Mac and iPhone (Milestone 41)

Import a finished Canva PNG for a saved verified game in the browser's **Celtics Hustle — finished post review** panel. JARVIS displays the image, a snapshot of the saved caption, and its game source. Approve post and Needs review save a decision shared across the Mac and the configured private Tailscale page on iPhone. Approval does not publish to Instagram.

PNG imports must decode successfully, pass checksum checks, and be 1080 × 1350 and no larger than 10 MB. Images are stored by SHA-256 under ignored `data/celtics-post-images/`; review metadata is in ignored `data/celtics-post-reviews.json`. Changed images or captions reset approval to Awaiting review; identical imports retain the decision. Revision checks reject stale changes from another device. Missing or unreadable images block approval but still allow Needs review. The image's depicted facts and photo identity are checked by the reviewer, not inferred from the filename or PNG validation.

User-run acceptance passed import/approval and reload on Mac, shared review decisions on iPhone, stale-decision rejection, replacement resetting approval, identical reimport preserving approval, restart persistence, and service-down recovery. The full root test suite, TypeScript, JavaScript syntax, and whitespace checks passed. PNG transfer from Canva remains manual. There is no game-end watcher, automatic photo selection, unattended Canva preparation, or Instagram publishing. Store queues coordinate one JARVIS service instance; unused immutable image artifacts are retained rather than automatically deleted.

### On-demand Post Preparation from a Supplied Photo (Milestone 42)

In the finished-post review panel, choose a saved verified game, select a PNG or JPEG game photo (up to 10 MB), and click **Prepare post**. JARVIS renders a 1080 × 1350 composition using the approved Canva-exported artwork and fonts, Boston on the left, the opponent nickname, game date, and FINAL. Photos use a center-cover crop with no filters. The result enters the existing review flow; inspect it before choosing Approve post or Needs review. Finished Canva PNG import remains available.

Install the dedicated Python runtime once using the [renderer setup instructions](src/celtics/renderer/README.md). Rendering uses the ignored `.venv/celtics-renderer` environment, not the temporary proof tools. The server accepts photo bytes rather than client-supplied filesystem paths, limits uploads and concurrency, removes temporary photos, and cancels work on disconnect or shutdown. Revision conflicts preserve the newer review. Uncertain outcomes reload saved state without automatically repeating preparation.

Live acceptance passed preparation and artwork appearance, iPhone viewing, stale-decision protection across devices, damaged-photo failure followed by successful retry, visible selected filenames, and restart persistence. Root automated tests and separate Python worker checks cover validation, cancellation, timeout, cleanup, and recovery. This is on-demand local preparation while the Mac and JARVIS are running. Automatic game watching, photo discovery, filters, operation while the Mac sleeps, and Instagram publishing are not included. The unsuccessful browser-automation experiment was retired.

### On-demand @celtics Photo Suggestions (Milestone 43)

Choose a saved verified game in finished-post review, click **Find photos**, and load individual previews from official @celtics posts. Inspect the photo and original post, then choose **Use this photo** and **Prepare post**. The downloaded PNG follows the existing revision-checked render and review flow. Preparation does not approve or publish anything. Local photo upload and finished Canva PNG import remain available.

The runtime uses `INSTAGRAM_ACCESS_TOKEN`, configured privately, to resolve the configured Instagram account and read @celtics media through Business Discovery. Missing or unavailable access leaves manual upload usable. Account lookup is cached for the running source; photos are fetched on demand. The bounded lookup examines up to 20 recent posts and 40 still-image candidates, including carousel photos. It matches publication times from game start through eight hours later and prioritizes opponent mentions. These are relevance clues, not verified game-photo identity; older games may have no candidates in the recent feed.

Image downloads allow only supported Instagram CDN hosts and PNG/JPEG data, with redirects rejected and bounded download size, time and decoded dimensions. Python normalizes accepted images to PNG. Server previews are bound to the selected draft and expire after ten minutes; browser previews are limited to eight images and 40 MiB. A loaded browser PNG can still be prepared after server-cache expiry until the page clears it. Switching games, refreshing review, or leaving clears staged selection and releases browser preview URLs. Finished posts and decisions persist across restarts; suggestions and previews do not.

Live acceptance passed lookup, preview quality, selected-photo preparation on Mac and iPhone, replacement awaiting review, refresh persistence, offline failure followed by retry, and restart recovery. The root suite passed 870 tests, with TypeScript and JavaScript syntax checks passing; separate Python checks cover decoding and rendering. This milestone requires the Mac and JARVIS to be running. It adds no watcher, automatic photo selection, filters, sleep-time execution, or Instagram publishing.

### Opt-in Celtics Final-score Watcher (Milestone 44)

Use **Enable watcher** in the browser to check immediately for the latest verified Celtics final. The server waits 60 seconds after each completed check before checking again, so watcher checks do not overlap. It reuses the existing verification and duplicate-safe draft service. An available draft is marked ready for photo selection; an earlier final may be returned on the first check. Source disagreement preserves the saved draft and asks for review instead of overwriting it. Network failures report uncertainty and retry on a later check.

The browser reads watcher status every five seconds without disabling available buttons during background polling. Enable, Stop and manual Refresh are explicit actions; a lost action reply is recovered by reading status, never repeating the action automatically. Mac and private iPhone views share the same server-side watcher. Closing the page does not stop it. **Stop watcher** cancels active work and clears its timer; JARVIS shutdown also stops it. Every JARVIS restart begins with the watcher disabled. Saved drafts and prepared posts remain persistent.

Keep the Mac awake and JARVIS running. Photo selection, composition, approval and saving the final image remain separate manual steps; nothing is published. The React Studio adds missing saved games in date order without a refresh and automatically selects the newest game on startup or while the Studio is untouched. Choosing an older game or beginning photo/review work pins that context; incoming games never discard a staged photo or interrupt that review. Failed list reads retry on later watcher checks. The watcher does not push a notification or choose photos.

User-run checks passed explicit enable/stop, repeated checks without duplicate drafts, shared Mac/iPhone status and stopping, offline retry/recovery, stable polling controls, and shutdown/restart with saved content intact. The integrated React UI also passed a real ESPN-final → watcher → automatic dropdown update → photo retrieval → prepared-post flow on both Mac and iPhone. Newest-game selection on opening passed live; automatically activating a newly finished game while idle remains a deferred live check, with simulated coverage passing. The root suite passed 895 tests and browser acceptance passed 33 tests; build, TypeScript, formatting and whitespace checks passed. Milestone 44 and the default-UI follow-up are closed. There is no operation while the Mac sleeps, automatic photo choice, unattended finished-post preparation, or Instagram publishing.

### On-demand Gameday Posts

Celtics Studio now has a separate Gameday mode. ESPN schedule/scoreboard agreement supplies the next matchup, both current total records, venue, date and ET tipoff; Boston stays left with home VS / away AT. The packaged Canva PDF preserves the original artwork and typography while game labels remain dynamic. Gameday photo search verifies the last head-to-head meeting across the current/preceding NBA seasons, pages backward through official @celtics media, and returns candidates from that game’s posting window. It shows the previous-game date/source and requires manual photo confirmation; it never substitutes recent unrelated posts. Preparation and approval reverify the game, preserve staged photos on conflicts, and use isolated Gameday storage. No automatic approval or publishing. See [implementation and live acceptance](docs/celtics-gameday.md). Live acceptance passed for the corrected layout, previous-meeting photo search, saved-post recovery after restart and the existing Final Score flow. Final checks passed: 934 root tests, 39 browser checks, 19 Python checks, build and TypeScript. This scope is complete.

### Manual Photo Choice, Editable Captions and Instagram Publishing (Milestone 45)

Celtics Studio retrieves filtered @celtics photos; you choose the background yourself for both Final Score and Gameday. Automatic proposal preparation and OpenAI photo selection have been removed. The watcher still verifies and saves games, but never selects a photo or publishes.

After preparing a post, edit and save its caption if desired, approve the saved version, then explicitly **Publish to Instagram** and confirm. A changed caption requires approval again. Revision checks preserve conflicting edits, and a persistent publishing journal prevents duplicate posts or blind retries after uncertain replies. Gameday details remain reverified. Temporary JPEG image hosting uses Cloudinary; JARVIS and Studio remain on your Mac/private URL. Private hosting configuration and Instagram publishing permission are required. Existing artwork, saved posts, manual PNG download and caption copying are preserved. See [setup, behavior and live acceptance](docs/instagram-publishing.md).

New Final Score captions derive streaks and Boston’s points leader from the existing ESPN responses when available. Gameday captions use home/road storylines, pregame streaks, concise viewing options and the requested hashtags. Existing saved posts and edited captions are preserved. See [caption rules](docs/caption-generation.md) and [six generated examples](docs/caption-examples.md).

### Conversational AI

Processes natural-language input, manages recent conversational context, and generates responses through OpenAI's Responses API using `gpt-6-luna`, low reasoning effort, and `store: false`. Conversation uses streamed text deltas so complete sentences can reach speech before the full answer finishes generating. The request contains the current system prompt, bounded history, selected saved facts when relevant, and the current user message. `src/conversation/history.ts` validates the versioned archive. New pairs enter history only after confirmed model completion, successful speech, and a current, uncancelled session.

Both OpenAI clients use a 30-second timeout with SDK retries disabled. Connection errors (including timeouts), HTTP 429, and HTTP 5xx permit Ollama fallback before playback starts; an answer is not restarted after partial playback. Authentication/configuration errors, incomplete OpenAI responses, and empty conversational output do not trigger fallback. Streamed responses require an explicit completed event with status `completed`; unfinished answers are not saved. The SDK stream controller is aborted when the speech attempt exits. Local fallback requests also have 30-second abort signals; classification uses `/api/generate`, and conversation uses `/api/chat`. Classification and conversation are separate stages, so their timeouts can accumulate. These are not a single end-to-end deadline.

Each command owns an `AbortController`, and both model stages receive its signal. Starting a replacement command aborts the previous controller. Wake-word interruption during speech, session reset, and shutdown abort and clear the active controller. Primary requests receive the signal through SDK request options; local fetches combine it with their timeout using `AbortSignal.any`. The caller's aborted signal means intentional cancellation, while a provider-only timeout still follows normal fallback/error recovery.

Cancelled classification returns `CANCELLED` without executing a command. Cancelled conversation returns `null` without speaking a late answer or saving the exchange. Checks cover entry, provider errors, successful late results, and post-speech history updates. The controller retains session guards and clears its active-controller reference only when the finishing command still owns it. Fallback warnings identify whether classification or response generation switched providers. The local model remains less reliable at following learning preferences than the primary model.

Wake-word monitoring now continues during `PROCESSING` as well as `IDLE` and `SPEAKING`. Processing starts with cleared wake/pending buffers so the original command audio is not reused as an interruption. Once a new wake word is recognized during processing or speech, JARVIS invalidates the old session, aborts its requests, and listens for the replacement command. “Jarvis, stop” uses the existing stop route to return to readiness without a model request. Detection still depends on VAD, periodic wake checks, Whisper transcription, and command-end detection; it is not instantaneous. Plain background speech without a recognized wake word does not replace the request.

The wake snapshot captures its state and session before transcription. Matching uses that captured state, while current-state, session, and shutdown checks decide whether the result can still apply. Request cancellation does not cancel Whisper transcription, undo completed commands or memory writes, or guarantee that a remote server stops computation. Playback stops separately; the PCM speech runner also aborts its active ElevenLabs request.

History saves run through a serialized Promise queue using snapshots. Each save writes a unique temporary file beside the destination and renames it into place; failed writes or renames attempt temporary-file cleanup while preserving the original error. This prevents partial-file replacement during normal operation. It does not provide coordination between multiple concurrently running JARVIS instances or guaranteed durability through a power failure.

### Speech Recognition

The Swift helper in `native/audio/main.swift` captures 44.1 kHz mono Float32 microphone audio through VoiceProcessingIO. A preallocated ring buffer moves samples out of the real-time callback; a persistent converter produces 16 kHz mono signed Int16 little-endian PCM on stdout. Diagnostics and playback events use stderr. TypeScript retains WebRTC VAD, Whisper transcription, wake-word recognition, and session management. SoX provides the same PCM format when the fallback is selected.

### Speech Synthesis

Complete sentences from streamed model text pass through the speech chunker, with chunks bounded to 200 characters. Native conversations feed ElevenLabs V4 PCM into one playback stream across successive text chunks. TypeScript sends at most 4096 PCM bytes per Base64-encoded command and waits for acceptance before sending another packet. Swift persistently resamples 24 kHz mono Int16 PCM into 44.1 kHz Float32 and feeds a circular playback buffer through the same VoiceProcessingIO unit used for capture. Conversion and command processing remain outside the real-time audio callback. Completion requires ended input and a drained buffer; a temporarily empty buffer outputs silence while waiting for more audio.

If PCM synthesis fails before the first playback request, buffered text is replayed through local Kokoro without rereading or duplicating model text. Once playback starts, failures stop the response rather than replay it. Local-command replies and file-only backends retain WAV generation; the WAV runner prepares one chunk ahead while the current file plays and deletes owned temporary files. TypeScript sends WAV paths and IDs to native playback or uses `afplay` in SoX mode.

SoX mode retains `afplay` playback. The speech wrapper uses `say` for supported failure paths; this fallback uses a separate playback path and does not have the same native interruption behavior. Native playback requests have a two-minute timeout, followed by a STOP request and a two-second acknowledgement limit. An unresponsive helper is terminated and the controller shuts down; restarting JARVIS is required.

### Speech Timing

`transcription` and `classification` measure individual stages. `request_to_first_text_delta` starts at the conversational OpenAI request and ends at its first nonempty text delta. `processing_to_first_speech_text` measures PROCESSING to the first complete sentence; `processing_to_first_playback_request` measures PROCESSING to the first audio submission. Their difference isolates opening-audio preparation. These PROCESSING-relative timings exclude the 720 ms command-end silence threshold. `request_to_stream_open` measures the API call until the SDK stream is obtained; the existing first-text timer also includes client setup. `last_observed_voice_to_processing` and `last_observed_voice_to_first_playback_request` include the wait after the last VAD voice frame observed while LISTENING. These use batched audio receipt timestamps, not exact microphone speech-end or audible-onset timestamps. They are omitted if no command speech frame was observed after entering LISTENING; wake acceptance and listening reset clear the timestamp, and each processing request snapshots its own value.

In a user-run two-request comparison per mode, WAV preparation averaged **1245 ms** versus **657 ms** for PCM (about **47% lower**). PROCESSING-to-first-playback averaged **4762 ms** versus **3521 ms**. The latter also includes varying classification/generation latency, and the generated sentences differed; this is a small live sample, not a controlled benchmark or latency guarantee. Further latency work remains under development.

### Intent Classification

Checks cancellation first, then uses `src/commands/direct.ts` for exact common phrases such as “what time is it”, “what's the date”, “what's my battery level”, “what's my battery percentage”, application open/launch requests, “pause apple music”, “resume apple music”, and “open/play study music”. The fixed map covers 25 phrases for eleven shortcut command identifiers, including the coding-session workflow, including both “what's my battery percentage” and “what is my battery percentage”. Matching lowercases, normalizes curly apostrophes and whitespace, removes trailing `.`, `!`, or `?`, and compares the whole phrase. It does not strip negation, surrounding quotes, or additional actions. Direct matches return an existing allowlisted command without either classification provider. Other wording is checked for conversational eligibility before model classification; contextual follow-ups and history clearing retain model routing. Speech synthesis still uses the configured speech provider.

After the direct-command and explicit memory-list shortcuts, `src/commands/conversational.ts` can route requests beginning `explain`, `define`, `describe`, `teach me`, `help me understand`, or `walk me through` directly to conversational generation. A nonempty topic is required. Whole-word action and command-subject exclusions retain model classification for inputs mentioning supported application/status targets, history, or action verbs such as `open`, `remember`, and `delete`. Eligible requests return `NONE` locally, skipping only the classification request; the conversational model still receives the usual history, selected memory, and cancellation signal. The exclusions are intentionally conservative lexical rules, not a complete semantic intent detector: for example, `explain computer memory` qualifies while `explain compile time` retains classification.

General questions beginning `how does`, `how do`, `how is`, `how's`, `what is`, or `what's` can also qualify. This question path additionally excludes personal references, saved-memory terms, and current-status terms; the six earlier explanation/teaching openings keep their previous behavior. Question normalization accepts curly apostrophes. For example, `what is a closure` can skip classification, while `what is my favorite color`, `what is the saved test phrase`, and `how's my battery` retain model routing. These filters cover listed words rather than all meanings or synonyms; broad bare `how` and `what` prefixes are not shortcuts.

Other wording uses a separate OpenAI request, with Ollama fallback, to distinguish conversational messages, approved local commands, and memory actions. Output is text: local commands remain allowlisted identifiers; memory objects are JSON parsed as `unknown` and checked with `isMemoryCommand()` before routing. This is runtime validation, not API-enforced structured output. Existing memory keys help the model reuse fact names; values are not supplied to classification. Limited previous-local-command context, explicit-list shortcuts, write/delete guards, and the missing-fact recall fallback remain in place. Failed classification returns `ERROR` without executing a command.

### Explicit Memory

`src/memory/` separates types, validation, key normalization, array operations, and file storage. Version-1 memory files contain a `facts` array. Validators reject blank keys/values and duplicate normalized keys. The controller loads facts before audio startup, serializes changes through `memoryUpdateQueue`, and calculates each update from the latest committed facts. `saveMemoryFile()` validates before filesystem changes, writes a unique same-directory temporary file, and renames it over the destination. Active memory changes only after the save succeeds.

Recall and listing wait for pending updates and do not save. Forgetting removes only the targeted normalized key. Memory command exchanges use their own controller branch and are not appended to the conversation-history archive. As with history storage, file replacement does not coordinate multiple independent JARVIS processes or guarantee durability through power loss.

### System Integration

Executes approved actions through macOS utilities and AppleScript, including application launch, battery status, and Apple Music playback controls.

## Development Roadmap

- [x] Establish local LLM communication.
- [x] Implement voice conversations with terminal feedback.
- [x] Maintain conversation history.
- [x] Persist completed exchanges across restarts, bound model context, and add session-only and history-clearing controls.
- [x] Implement text-to-speech.
- [x] Capture microphone audio.
- [x] Integrate speech transcription.
- [x] Integrate voice activity detection and wake-word activation.
- [x] Implement command classification with limited conversational context.
- [x] Support approved macOS application controls.
- [x] Retrieve time, date, and battery information.
- [x] Add study music and Apple Music playback commands.
- [x] Add worker-based Kokoro synthesis, text chunking, and speech interruption.
- [x] Integrate native VoiceProcessingIO capture and Kokoro playback, with PCM streaming and a manual SoX fallback.
- [ ] Improve wake-word reliability, failure recovery, and shutdown handling.
- [ ] Improve conversational voice interaction.
- [x] Add a separate explicit fact store with remember, update, recall, review, and targeted forgetting.
- [x] Use selected saved facts as bounded context in general conversation.
- [x] Rank memory by current-request relevance, pack the context budget, normalize spelling aliases, and support bounded follow-ups with regression tests.
- [x] Add OpenAI classification and conversation with validated routing and local Ollama fallback.
- [x] Cancel obsolete primary/fallback model requests and distinguish intentional cancellation from timeout/error recovery.
- [x] Recognize wake-word stop/replacement requests during processing, preserving speech interruption and guarding late wake results.
- [x] Stream model text into ElevenLabs V4 PCM playback, retain pre-playback Kokoro fallback, and measure faster first speech (Milestone 16).
- [x] Bypass model classification for exact common commands while preserving cancellation and model routing for unmatched requests (Milestone 17).
- [x] Bypass model classification for eligible explanation and teaching requests with conservative action/subject exclusions (Milestone 18).
- [x] Extend conversational shortcuts to six general-question openings with personal, saved-memory, and status exclusions (Milestone 19).
- [x] Improve memory retrieval with paraphrase aliases, bounded complete-value matching, and color-subject filtering for direct requests and supported follow-ups (Milestone 20).
- [x] Extend subject filtering to color, name, and purpose, including weaker shared-token matches, comparisons, and supported follow-ups (Milestone 21).
- [x] Add opt-in retrieval decision diagnostics and explicit rover/boat plural aliases (Milestone 22).
- [x] Filter weaker unrelated subject matches across recognized attributes while preserving comparisons and explicit value references (Milestone 23).
- [x] Preserve bounded session retrieval context across consecutive follow-ups and explicit recall, with topic replacement, completion/reset guards, and unresolved-pronoun filtering (Milestone 24).
- [x] Review latency, add stream-open/observed-voice timing, reduce the endpoint to 720 ms, and select Luna for conversation after sampled latency and quality checks (Milestone 25).
- [x] Extend color/name/purpose follow-up wording, provide standing teaching-preference context across clarification turns, and route exact battery-percentage requests locally (Milestone 26).
- [x] Add the first local Mark II workflow: request the JARVIS workspace and speak a validated project checkpoint, with step results and cancellation (Milestone 27).
- [x] Add a local browser interface for preparing and cancelling the coding-session workflow, with status, step outcomes, briefing, request protections, and connection recovery (Milestone 28).
- [x] Reuse the browser workflow from an iPhone over private Tailscale HTTPS access, preserving loopback binding, exact origin checks, and connection recovery (Milestone 29).
- [x] Add a read-only Git branch and file-count summary to the shared coding-session briefing, with bounded process execution and explicit failure/cancellation outcomes (Milestone 30).
- [x] Route voice and browser coding-session requests through one workflow service, with ID-specific results, bounded history, and owned cancellation (Milestone 31).
- [x] Coordinate workflow-service and voice startup/shutdown through one launcher (Milestone 32).
- [x] Include an optional user-supplied goal in coding-session preparation (Milestone 33).
- [x] Persist coding-session handoff notes across refreshes and restarts (Milestone 34).
- [x] Protect handoff notes from stale edits with revision-aware saving (Milestone 35).
- [x] Prepare on-demand verified Celtics final-score drafts with captions, sources, and duplicate prevention (Milestone 36).
- [x] Create tracked Canva copies and fill two-layer scorecards through the editor app, with manual review, photos, and export (Milestone 37).
- [x] Build and upload the Canva editor bundle so normal scorecard editing no longer needs a local port-8080 server (Milestone 38).
- [x] Apply an approved unfiltered game photo behind the Canva scorecard, with replacement and upload-failure recovery (Milestone 39).
- [x] Export a finished PNG through the Canva app with a dimension-checked preview and explicit open/save action (Milestone 40).
- [x] Import and review finished PNG posts on Mac/iPhone, with persistent decisions and stale-revision protection (Milestone 41).
- [x] Prepare a local scorecard from a supplied photo using the approved artwork and manual review (Milestone 42).
- [x] Find @celtics photo candidates on demand, inspect previews, and prepare a selected photo for manual review (Milestone 43).
- [x] Watch for verified Celtics finals with opt-in polling, duplicate-safe saving and shared Mac/iPhone status while JARVIS runs (Milestone 44).
- [x] Complete manual Instagram publishing acceptance for Final Score and Gameday (Milestone 45; publication, saved links, duplicate protection and temporary-image cleanup passed).
- [ ] Integrate Arduino-based hardware.
- [ ] Explore custom model fine-tuning and training.

## Project Vision

The ultimate vision is to create a JARVIS-inspired AI system that extends beyond a traditional chatbot.

Future iterations may combine:

- **Intelligence:** Conversational reasoning and contextual understanding.
- **Voice:** Natural, responsive spoken interactions.
- **Automation:** Practical control over desktop applications and workflows.
- **Memory:** Persistent knowledge and contextual awareness.
- **Hardware:** Communication with physical devices and custom displays.
- **Custom AI:** Experimentation with training and fine-tuning personally developed models.

The project is intended to evolve alongside my knowledge of software engineering, machine learning, and embedded systems.

## Security and Privacy

JARVIS uses a hybrid local/cloud architecture.

- Primary classification sends the classification prompt, current utterance, known memory keys, and relevant previous-command context to OpenAI. Conversation sends the current system prompt, bounded recent exchanges, selected relevant fact values, and the current utterance.
- `store: false` is set on Responses API requests; it does not make inference local or establish a blanket zero-retention guarantee.
- Local fallback inference is handled through Ollama. It is availability fallback, not a selectable offline-only mode; primary requests still try OpenAI first.
- Whisper transcription and fallback Kokoro synthesis run locally after model downloads.
- Primary ElevenLabs synthesis sends response text to an external service; PCM streaming changes delivery timing, not where synthesis runs.
- Sensitive configuration files and credentials should not be committed.
- Saved history and facts remain local JSON files under Git-ignored `data/`; Git exclusion does not encrypt them.
- Microphone recordings and generated audio should remain excluded from version control unless explicitly intended as test assets.
- Operating-system commands should be validated before execution.
- Future automation capabilities should use explicit permissions and appropriate safety checks.

## Project Status

**Active Development**

Milestone 9 native audio validation includes intelligible streamed audio, Whisper transcription, repeated wake-word interruption, silent-listening trials without reported self-activation, fallback operation, shutdown during speech, unexpected helper-exit cleanup, and acknowledged playback-timeout recovery. Missing STOP acknowledgement and forced termination were checked with simulated timers; echo suppression has not yet been quantitatively measured for production Kokoro playback.

Milestone 10 history validation includes recall after restart, omission of interrupted exchanges and local commands, preservation of rejected history files, session-only operation without changing the saved file, and live session/persistent clearing. Isolated checks cover queued save ordering, snapshots, save-failure handling, atomic replacement cleanup, schema validation, and startup/runtime context limits. TypeScript and native audio self-tests passed at closeout. That milestone established conversation-history persistence rather than a separate fact store.

Milestone 11 adds explicit fact storage. Live tests verified remembering, recall after restart, listing, update without duplication, persistent forgetting, missing-fact responses, independence from conversation-history clearing, and refusal to overwrite an unsupported memory-file version. Isolated checks cover validation, command guards, parsing, queued updates, persistence failure, and temporary-file cleanup. The small model produced inconsistent list and missing-fact classifications during development; the documented code-level shortcuts, guards, and recall fallback were added in response. Arbitrary wording and semantic key matching remain model-dependent. TypeScript and whitespace checks pass; isolated memory checks are not yet a committed automated test suite.

Milestone 12 adds bounded, request-specific memory context and OpenAI primary classification/conversation with local fallback. User-run tests verified relevant personalization, saved learning-preference use and an explicit solution override, updated and forgotten facts across restarts, preservation of other facts, and interruption. Both primary paths worked with Ollama stopped. Separate injected connection failures exercised classification and conversation fallback; the injections and diagnostic prompt were removed. A saved instruction-attempt phrase was discussed as data without changing identity in the tested case. TypeScript and whitespace checks passed. Local fallback still has weaker instruction following; keyword retrieval and prompt boundaries are not general semantic or security guarantees. Timeout and incomplete-response guards were reviewed, but live timeout-expiry and incomplete-response failure cases were not separately exercised.

Milestone 13 improves retrieval with current-request-first scoring, stable ties, skip-and-continue budget packing, spelling aliases, broader teaching cues, and limited previous-request context. Live trials verified a rover-color follow-up, a switch to teaching promises without rover references, and conversational continuity on a later promises follow-up. Isolated integration checks separately verified the request-only memory snapshot. A crowded-memory edge case initially excluded the answer behind ten old-subject matches; revised scoring fixes it and has a regression test. All 15 `npm test` cases, TypeScript, and whitespace checks pass. General semantic retrieval and multi-turn subject tracking remain future work.

Milestone 14 adds per-command request cancellation, ownership-safe cleanup, quiet cancelled results, and combined fallback timeout/cancellation signals. Live checks passed shutdown during processing without a late answer or error, and speech interruption followed by a new time command. All 36 tests, TypeScript, and whitespace checks pass. Simulated cancellation tests cover both providers, late replies, body reads, speech/history protection, timeouts, and recovery on a later request. Two late classification-fallback error races were reproduced and fixed. Full voice-controller lifecycle behavior was reviewed and exercised live, rather than covered by the isolated provider test harness.

Milestone 15 enables processing-time wake-word stop and replacement with fresh interruption audio and captured-state matching. Live tests passed processing stop followed by a time request, replacement during processing, normal uninterrupted completion, and existing speech interruption. These live checks used the local fallback during development. The seven new controller tests exercise the real controller with simulated audio/transcription/providers, including stale wake results, state changes during transcription, and old-command cleanup. All 43 tests passed with temporary forced-fallback throws removed; TypeScript and whitespace checks passed. Recognition latency and transcription resource use remain environment-dependent.

JARVIS is an ongoing personal project. Features, architecture, and dependencies may change as development progresses.

## Author

Developed by [duzinhoml](https://github.com/duzinhoml).

Computer Science student and aspiring software engineer with an interest in artificial intelligence, full-stack development, and embedded systems.

## Disclaimer

This is an independent, fan-inspired personal project and is not affiliated with, endorsed by, or sponsored by Marvel Studios or Disney.

---

**"Just a rather very intelligent system."**
