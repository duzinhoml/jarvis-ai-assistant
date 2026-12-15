const startButton = document.getElementById("start-workflow");
const cancelButton = document.getElementById("cancel-workflow");
const statusText = document.getElementById("workflow-status");
const stepsList = document.getElementById("workflow-steps");
const briefingText = document.getElementById("workflow-briefing");

const sessionGoalInput = document.getElementById("session-goal");

const handoffContentInput = document.getElementById("handoff-content");
const saveHandoffButton = document.getElementById("save-handoff");
const handoffStatusText = document.getElementById("handoff-status");
const handoffUpdatedText = document.getElementById("handoff-updated");

const handoffConflictPanel = document.getElementById("handoff-conflict");
const handoffLatestContent = document.getElementById("handoff-latest-content");
const useLatestHandoffButton = document.getElementById("use-latest-handoff");

const startCelticsButton = document.getElementById("start-celtics");
const cancelCelticsButton = document.getElementById("cancel-celtics");
const celticsStatusText = document.getElementById("celtics-status");
const celticsResultPanel = document.getElementById("celtics-result");

let currentRun = null;
let pollTimer = null;
let requestVersion = 0;
let cancellationRequestedId = null;

let loadedHandoffRevision = undefined;
let conflictingHandoffSnapshot = undefined;

const stopPolling = () => {
  clearTimeout(pollTimer);
  pollTimer = null;
};

const fetchJson = async (url, options = {}) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const data = await response.json();
    return { response, data };
  } finally {
    clearTimeout(timeout);
  }
};

const readRun = (data) => {
  const run = data?.run;
  if (run === null) return null;

  const statuses = ["running", "completed", "failed", "cancelled"];
  const stepStatuses = ["completed", "failed", "cancelled", "skipped"];

  if (
    !run ||
    typeof run.id !== "string" ||
    !run.id ||
    !statuses.includes(run.status) ||
    (run.message !== undefined && typeof run.message !== "string")
  ) {
    throw new Error("The server returned an invalid workflow status.");
  }

  if (
    run.result !== undefined &&
    (!run.result ||
      !Array.isArray(run.result.steps) ||
      run.result.steps.some(
        (step) =>
          !step ||
          typeof step.step !== "string" ||
          !stepStatuses.includes(step.status) ||
          typeof step.message !== "string",
      ) ||
      (run.result.briefing !== undefined &&
        typeof run.result.briefing !== "string"))
  ) {
    throw new Error("The server returned invalid workflow results.");
  }

  return run;
};

const showConnectionError = (message) => {
  stopPolling();
  startButton.disabled = true;
  cancelButton.disabled = true;
  statusText.textContent = message;
};

const renderRun = (run) => {
  stopPolling();

  currentRun = run;
  if (run?.status !== "running" || run.id !== cancellationRequestedId) {
    cancellationRequestedId = null;
  }

  stepsList.replaceChildren();
  briefingText.textContent = "";

  if (run === null) {
    startButton.disabled = false;
    cancelButton.disabled = true;
    statusText.textContent = "Ready to prepare your coding session.";
    return;
  }

  const isRunning = run.status === "running";
  const isCancelling = isRunning && run.id === cancellationRequestedId;
  startButton.disabled = isRunning;
  cancelButton.disabled = !isRunning || isCancelling;

  const statusMessages = {
    running: "Preparing your coding session…",
    completed: "Your coding session is ready.",
    failed: "The workflow failed. Review the available details below.",
    cancelled:
      "The workflow was cancelled. Some actions may already have completed.",
  };

  statusText.textContent = statusMessages[run.status];

  if (run.message) {
    statusText.textContent = run.message;
  }
  if (isCancelling) {
    statusText.textContent =
      "Cancellation requested. Waiting for the workflow to stop.";
  }

  const stepLabels = {
    read_git_status: "Read Git status",
    open_workspace: "Open workspace",
    read_checkpoint: "Read checkpoint",
    prepare_briefing: "Prepare briefing",
  };

  for (const step of run.result?.steps ?? []) {
    const listElement = document.createElement("li");
    listElement.textContent = `${stepLabels[step.step] ?? step.step}: ${step.status} — ${step.message}`;
    stepsList.append(listElement);
  }

  if (run.status === "completed") {
    briefingText.textContent = run.result?.briefing ?? "";
  }

  if (isRunning) pollTimer = setTimeout(refreshRun, 500);
};

const refreshRun = async () => {
  const version = ++requestVersion;

  try {
    const { response, data } = await fetchJson("/api/run");
    if (!response.ok) {
      throw new Error("The workflow status request failed.");
    }

    if (version !== requestVersion) return;
    renderRun(readRun(data));
  } catch (error) {
    if (version !== requestVersion) return;

    showConnectionError(
      "Could not read the workflow status. Refresh the page to try again.",
    );
  }
};

startButton.addEventListener("click", async () => {
  if (startButton.disabled) return;

  const goal = sessionGoalInput.value.trim();
  if (goal.length > 300) {
    statusText.textContent =
      "Keep your session goal to 300 characters or fewer.";
    return;
  }

  const version = ++requestVersion;
  stopPolling();
  cancellationRequestedId = null;

  startButton.disabled = true;
  cancelButton.disabled = true;
  statusText.textContent = "Requesting a coding session…";
  stepsList.replaceChildren();
  briefingText.textContent = "";

  try {
    const { response, data } = await fetchJson("/api/run", {
      method: "POST",
      headers: {
        "x-jarvis-request": "workflow",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(goal.length ? { goal } : {}),
    });

    if (version !== requestVersion) return;
    if (response.status === 409) {
      await refreshRun();
      return;
    }
    if (!response.ok) {
      throw new Error("The workflow start request was not accepted.");
    }

    const run = readRun(data);
    if (run === null)
      throw new Error("The server did not identify the requested workflow.");
    renderRun(run);
  } catch (error) {
    if (version !== requestVersion) return;
    showConnectionError(
      "Could not confirm whether the workflow started. Refresh the page to check its status before trying again.",
    );
  }
});

cancelButton.addEventListener("click", async () => {
  if (cancelButton.disabled || currentRun?.status !== "running") return;

  const version = ++requestVersion;

  const runId = currentRun.id;
  cancellationRequestedId = runId;
  startButton.disabled = true;
  cancelButton.disabled = true;
  statusText.textContent = "Requesting cancellation…";

  stopPolling();

  try {
    const { response } = await fetchJson(
      `/api/run/${encodeURIComponent(runId)}/cancel`,
      {
        method: "POST",
        headers: { "x-jarvis-request": "workflow" },
      },
    );

    if (version !== requestVersion) return;
    if (response.status === 409) {
      await refreshRun();
      return;
    }

    if (!response.ok) {
      throw new Error("The cancellation request was not accepted.");
    }

    await refreshRun();
  } catch (error) {
    if (version !== requestVersion) return;
    showConnectionError(
      "Could not confirm cancellation. Refresh the page to check the workflow status.",
    );
  }
});

const readHandoffNote = (data) => {
  const note = data?.note;
  if (note === null) return null;

  if (typeof note !== "object" || note === null || Array.isArray(note)) {
    throw new Error("The server returned an invalid handoff note.");
  }

  if (
    typeof note.content !== "string" ||
    !note.content.trim().length ||
    note.content.length > 2000 ||
    typeof note.updatedAt !== "string"
  ) {
    throw new Error("The server returned an invalid handoff note.");
  }

  const date = new Date(note.updatedAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== note.updatedAt) {
    throw new Error("The server returned an invalid handoff note.");
  }

  return note;
};

const readHandoffSnapshot = (data) => {
  const note = readHandoffNote(data);
  const revision = data?.revision;

  if (note === null) {
    if (revision !== null) {
      throw new Error("The server returned an invalid handoff revision.");
    }
  }

  if (note) {
    if (typeof revision !== "string" || !revision.match(/^[a-f0-9]{64}$/)) {
      throw new Error("The server returned an invalid handoff revision.");
    }
  }

  return { note, revision };
};

const loadHandoff = async () => {
  loadedHandoffRevision = undefined;
  handoffContentInput.disabled = true;
  saveHandoffButton.disabled = true;
  handoffStatusText.textContent = "Loading saved handoff...";

  try {
    const { response, data } = await fetchJson("/api/handoff");
    if (!response.ok)
      throw new Error("The saved handoff request was not accepted.");

    const snapshot = readHandoffSnapshot(data);
    const note = snapshot.note;

    const formattedDate =
      note !== null ? new Date(note.updatedAt).toLocaleString() : "";
    handoffContentInput.value = note ? note.content : "";
    handoffUpdatedText.textContent = note ? `Last saved: ${formattedDate}` : "";

    loadedHandoffRevision = snapshot.revision;

    handoffContentInput.disabled = false;
    saveHandoffButton.disabled = false;
    handoffStatusText.textContent = note
      ? "Saved handoff loaded. Edits are saved only when you press Save."
      : "No saved handoff yet. Write a note and press Save.";
  } catch (error) {
    handoffContentInput.disabled = true;
    saveHandoffButton.disabled = true;
    handoffStatusText.textContent =
      "Could not load the saved handoff. Refresh the page to try again.";
  }
};

saveHandoffButton.addEventListener("click", async () => {
  if (saveHandoffButton.disabled === true) return;
  if (loadedHandoffRevision === undefined) return;

  const content = handoffContentInput.value.trim();
  if (!content.length || content.length > 2000) {
    handoffStatusText.textContent =
      "Write a handoff note between 1 and 2000 characters before saving.";
    return;
  }

  handoffContentInput.disabled = true;
  saveHandoffButton.disabled = true;
  handoffStatusText.textContent = "Saving handoff...";

  try {
    const { response, data } = await fetchJson("/api/handoff", {
      method: "POST",
      headers: {
        "x-jarvis-request": "workflow",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        content,
        expectedRevision: loadedHandoffRevision,
      }),
    });

    if (response.status === 409) {
      const snapshot = readHandoffSnapshot(data);
      conflictingHandoffSnapshot = snapshot;

      handoffLatestContent.textContent =
        snapshot.note !== null
          ? snapshot.note.content
          : "No handoff note is currently saved.";

      handoffConflictPanel.hidden = false;
      handoffStatusText.textContent =
        "A newer handoff is saved. Your draft has not been saved or replaced. Review the latest note below.";

      return;
    }

    if (!response.ok) throw new Error("The handoff save was not confirmed.");

    const snapshot = readHandoffSnapshot(data);
    const note = snapshot.note;

    if (note === null) throw new Error("The handoff save was not confirmed.");

    const formattedDate = new Date(note.updatedAt).toLocaleString();

    handoffContentInput.value = note.content;
    handoffUpdatedText.textContent = `Last saved: ${formattedDate}`;
    handoffStatusText.textContent =
      "Handoff saved. It will be available after refreshing or restarting JARVIS.";

    loadedHandoffRevision = snapshot.revision;
  } catch (error) {
    handoffStatusText.textContent =
      "Could not confirm the save. Your draft is still here; the saved note may have changed.";
  } finally {
    handoffContentInput.disabled = false;
    saveHandoffButton.disabled = conflictingHandoffSnapshot !== undefined;
  }
});

useLatestHandoffButton.addEventListener("click", () => {
  if (conflictingHandoffSnapshot === undefined) return;

  const note = conflictingHandoffSnapshot.note;

  handoffContentInput.value = note !== null ? note.content : "";
  handoffUpdatedText.textContent =
    note !== null
      ? `Last saved: ${new Date(note.updatedAt).toLocaleString()}`
      : "";

  loadedHandoffRevision = conflictingHandoffSnapshot.revision;
  conflictingHandoffSnapshot = undefined;

  handoffConflictPanel.hidden = true;
  handoffLatestContent.textContent = "";

  handoffContentInput.disabled = false;
  saveHandoffButton.disabled = false;
  handoffStatusText.textContent =
    "Latest saved handoff loaded. No new save was made. You can edit it and save when ready.";
});

refreshRun();
loadHandoff();

(() => {
  if (!startCelticsButton) return;

  const heading = document.getElementById("celtics-result-heading");
  const image = document.getElementById("celtics-scorecard");
  const caption = document.getElementById("celtics-caption");
  const source = document.getElementById("celtics-source");
  const verified = document.getElementById("celtics-verified");
  const savedStatus = document.getElementById("celtics-saved-status");
  const savedList = document.getElementById("celtics-saved-drafts");

  let run = null;
  let version = 0;
  let savedVersion = 0;
  let previewVersion = 0;
  let timer = null;
  let cancellingId = null;

  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  const readDraft = (draft) => {
    const game = draft?.game;

    if (
      !draft ||
      !/^espn-[0-9]+$/.test(draft.id) ||
      !game ||
      game.provider !== "espn" ||
      game.status !== "final" ||
      draft.id !== `espn-${game.gameId}` ||
      game.sourceUrl !==
        `https://www.espn.com/nba/game/_/gameId/${game.gameId}` ||
      !Number.isFinite(Date.parse(game.verifiedAt)) ||
      typeof draft.caption !== "string" ||
      typeof draft.scorecardSvg !== "string" ||
      !draft.scorecardSvg.startsWith("<svg")
    ) {
      throw new Error("Invalid Celtics draft response.");
    }

    return draft;
  };

  const readStatus = (data, expectedId) => {
    const value = data?.run;

    if (value === null && expectedId === undefined) return null;
    if (
      !value ||
      typeof value.id !== "string" ||
      !uuid.test(value.id) ||
      (expectedId !== undefined && value.id !== expectedId) ||
      !["running", "completed", "failed", "cancelled"].includes(value.status)
    ) {
      throw new Error("Invalid Celtics run response.");
    }

    if (value.status === "completed") {
      const outcome = value.outcome;

      if (
        !outcome ||
        ![
          "created",
          "existing",
          "source_changed",
          "not_found",
          "unverified",
        ].includes(outcome.status)
      ) {
        throw new Error("Invalid Celtics outcome response.");
      }

      if (["created", "existing", "source_changed"].includes(outcome.status))
        readDraft(outcome.draft);
    }

    return value;
  };

  const hidePreview = () => {
    previewVersion++;
    celticsResultPanel.hidden = true;
    image.removeAttribute("src");
    source.removeAttribute("href");
    caption.textContent = "";
    verified.textContent = "";
  };

  const showDraft = (input, label) => {
    const draft = readDraft(input);
    heading.textContent = label;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(draft.scorecardSvg)}`;
    caption.textContent = draft.caption;
    source.href = draft.game.sourceUrl;
    verified.textContent = `Originally verified against ESPN: ${new Date(draft.game.verifiedAt).toLocaleString()}.`;
    celticsResultPanel.hidden = false;
  };

  const loadSaved = async () => {
    const token = ++savedVersion;

    try {
      const { response, data } = await fetchJson("/api/celtics/drafts");
      if (token !== savedVersion) return;
      if (!response.ok || !Array.isArray(data?.drafts))
        throw new Error("Drafts unavailable.");

      const drafts = data.drafts.map(readDraft);
      savedList.replaceChildren();

      for (const draft of [...drafts].reverse()) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `View saved draft ${draft.id}`;
        button.addEventListener("click", async () => {
          hidePreview();
          const token = previewVersion;
          savedStatus.textContent = "Loading saved draft...";

          try {
            const { response, data } = await fetchJson(
              `/api/celtics/drafts/${draft.id}`,
            );
            if (token !== previewVersion) return;
            if (!response.ok || data?.draft?.id !== draft.id)
              throw new Error("Draft unavailable.");

            showDraft(data.draft, "Previously saved draft");
            savedStatus.textContent =
              "Saved draft loaded. This does not recheck the score.";
          } catch (error) {
            if (token === previewVersion) {
              savedStatus.textContent =
                "Could not load that saved draft. Refresh to try again.";
            }
          }
        });

        item.append(button);
        savedList.append(item);
      }
      savedStatus.textContent = drafts.length
        ? "Choose a saved draft to review. Opening it does not recheck the score."
        : "No saved Celtics drafts yet.";
    } catch (error) {
      if (token !== savedVersion) return;

      savedList.replaceChildren();
      savedStatus.textContent =
        "Could not load saved Celtics drafts. Refresh to try again.";
    }
  };

  const connectionError = () => {
    clearTimeout(timer);
    startCelticsButton.disabled = true;
    cancelCelticsButton.disabled = true;
    celticsStatusText.textContent =
      "Could not confirm the Celtics request status. It may still be running or have saved a draft. Refresh to reconnect.";
  };

  const render = (value, token) => {
    clearTimeout(timer);
    run = value;

    if (run?.id !== cancellingId || run?.status !== "running")
      cancellingId = null;

    startCelticsButton.disabled = run?.status === "running";
    cancelCelticsButton.disabled =
      run?.status !== "running" || cancellingId !== null;

    if (!run) {
      celticsStatusText.textContent =
        "Ready to draft a Celtics final-score post.";

      return;
    }
    if (run.status === "running") {
      celticsStatusText.textContent = cancellingId
        ? "Cancellation requested. Waiting for the request to stop…"
        : "Checking the latest completed Celtics game and preparing the draft…";
      timer = setTimeout(() => refresh(token, run.id), 500);
      return;
    }
    hidePreview();
    if (run.status === "completed") {
      const outcome = run.outcome;
      const messages = {
        created:
          "Celtics draft saved. Review the scorecard, caption, and source below. Nothing was published.",
        existing:
          "This game's draft is already saved. No duplicate was created. Its original verification time is shown below.",
        source_changed:
          "ESPN's game details differ from the saved draft. The existing draft was preserved; review the source before using it.",
        not_found:
          "No completed Celtics game was found within the past 30 days. No draft was created.",
        unverified:
          "The final score could not be verified. No draft was created.",
      };
      celticsStatusText.textContent = messages[outcome.status];
      if (["created", "existing"].includes(outcome.status))
        showDraft(
          outcome.draft,
          outcome.status === "created"
            ? "New final-score draft"
            : "Previously saved draft — no duplicate created",
        );
    } else {
      celticsStatusText.textContent =
        run.status === "cancelled"
          ? "The Celtics request was cancelled. A draft may already have been saved; check Saved drafts."
          : "The Celtics draft could not be prepared. No result was confirmed; check Saved drafts before retrying.";
    }
    void loadSaved();
  };

  const refresh = async (token, id) => {
    try {
      const { response, data } = await fetchJson(
        id ? `/api/celtics/run/${id}` : "/api/celtics/run",
      );
      if (token !== version) return;
      if (!response.ok) throw new Error("Run unavailable.");
      render(readStatus(data, id), token);
    } catch (error) {
      if (token === version) connectionError();
    }
  };

  startCelticsButton.addEventListener("click", async () => {
    if (startCelticsButton.disabled) return;
    const token = ++version;
    clearTimeout(timer);
    hidePreview();
    startCelticsButton.disabled = true;
    cancelCelticsButton.disabled = true;
    celticsStatusText.textContent = "Starting Celtics draft request…";
    let id;
    try {
      id = crypto.randomUUID();
      const { response, data } = await fetchJson("/api/celtics/run", {
        method: "POST",
        headers: { "x-jarvis-request": "workflow", "x-jarvis-run-id": id },
      });
      if (token !== version) return;
      if (response.status === 409) {
        await refresh(token);
        return;
      }
      if (response.status !== 202) throw new Error("Start not confirmed.");
      render(readStatus(data, id), token);
    } catch (error) {
      if (token === version) {
        if (id) await refresh(token, id);
        else connectionError();
      }
    }
  });

  cancelCelticsButton.addEventListener("click", async () => {
    if (cancelCelticsButton.disabled || run?.status !== "running") return;
    const id = run.id;
    const token = ++version;
    clearTimeout(timer);
    cancellingId = id;
    cancelCelticsButton.disabled = true;
    celticsStatusText.textContent = "Requesting cancellation…";
    try {
      const { response, data } = await fetchJson(
        `/api/celtics/run/${id}/cancel`,
        {
          method: "POST",
          headers: { "x-jarvis-request": "workflow" },
        },
      );
      if (token !== version) return;
      if (response.status === 409) {
        await refresh(token, id);
        return;
      }
      if (response.status !== 202)
        throw new Error("Cancellation not confirmed.");
      render(readStatus(data, id), token);
    } catch (error) {
      if (token === version) await refresh(token, id);
    }
  });

  celticsStatusText.textContent = "Connecting to Celtics draft service…";
  void refresh(version);
  void loadSaved();
})();
