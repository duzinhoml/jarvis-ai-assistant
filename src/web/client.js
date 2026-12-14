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
