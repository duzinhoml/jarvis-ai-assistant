(() => {
  const byId = (id) => document.getElementById(id);
  const connect = byId("canva-connect");
  if (!connect) return;
  const disconnect = byId("canva-disconnect");
  const refresh = byId("canva-refresh");
  const prepare = byId("canva-prepare");
  const editorData = byId("canva-editor-data");
  const editorMessage = byId("canva-editor-message");
  const select = byId("canva-draft");
  const draftsStatus = byId("canva-drafts-status");
  const status = byId("canva-status");
  const open = byId("canva-open");
  let snapshot = null;
  let operation = false;
  let version = 0;
  let timer;

  const canvaUrl = (value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        !url.port &&
        (url.hostname === "canva.com" || url.hostname.endsWith(".canva.com"))
      );
    } catch {
      return false;
    }
  };
  const request = async (path, body) => {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      ...(body === undefined
        ? {}
        : {
            headers: {
              "Content-Type": "application/json",
              "x-jarvis-request": "workflow",
            },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(
        typeof data?.error === "string"
          ? data.error
          : "The Canva request was not confirmed.",
      );
    return data;
  };
  const buttons = () => {
    const busy = operation || !snapshot || snapshot.busy;
    connect.disabled =
      busy || !["disconnected", "authorizing"].includes(snapshot?.connection);
    disconnect.disabled =
      busy || !["connected", "authorizing"].includes(snapshot?.connection);
    prepare.disabled =
      busy || snapshot?.connection !== "connected" || !select.value;
    if (editorData) editorData.disabled = operation || !select.value;
    select.disabled = busy;
  };
  const render = () => {
    const record = snapshot?.records.find((r) => r.draftId === select.value);
    open.hidden = !canvaUrl(record?.editUrl);
    if (open.hidden) open.removeAttribute("href");
    else open.href = record.editUrl;
    status.textContent =
      record?.message ??
      {
        unconfigured:
          "Canva is not configured. Set CANVA_CLIENT_ID and CANVA_CLIENT_SECRET privately in the project's .env file or launch environment, then restart JARVIS.",
        disconnected:
          "Canva is disconnected. Connect on this Mac to prepare a copy.",
        authorizing:
          "Canva authorization is pending. Finish sign-in, or start Connect Canva again if it expired.",
        connected:
          "Canva is connected. Select a saved verified game, create or reuse its tracked copy, and fill it using the Canva editor app.",
      }[snapshot?.connection] ??
      "Canva status is unavailable.";
    buttons();
  };
  const readSnapshot = (data) => {
    if (
      !data ||
      !["unconfigured", "disconnected", "authorizing", "connected"].includes(
        data.connection,
      ) ||
      typeof data.busy !== "boolean" ||
      !Array.isArray(data.records) ||
      data.records.some(
        (r) =>
          !r ||
          !/^espn-[0-9]+$/.test(r.draftId) ||
          typeof r.message !== "string" ||
          ![
            "preparing",
            "copy_ready",
            "preview",
            "saving",
            "saved",
            "discarding",
            "discarded",
            "needs_review",
          ].includes(r.status),
      )
    ) {
      throw new Error("The Canva status response is invalid.");
    }
    return data;
  };
  const update = async (loadDrafts = false) => {
    const token = ++version;
    clearTimeout(timer);
    try {
      const next = readSnapshot(await request("/api/canva/status"));
      let drafts;
      let draftsError = false;
      if (loadDrafts) {
        try {
          const data = await request("/api/celtics/drafts");
          if (!Array.isArray(data?.drafts))
            throw new Error("Saved games are unavailable.");
          drafts = data.drafts;
        } catch {
          // Draft storage is independent of the Canva authorization connection.
          drafts = [];
          draftsError = true;
        }
      }
      if (token !== version) return;
      snapshot = next;
      if (drafts) {
        draftsStatus.textContent = draftsError
          ? "Saved Celtics drafts could not be loaded. You can still connect Canva. Refresh status to retry; existing drafts have not been changed."
          : drafts.length
            ? "Choose a saved verified game for its tracked Canva copy and editor data."
            : "No saved verified games are available. Prepare a Celtics final-score draft above, then refresh Canva status.";
        const previous = select.value;
        select.replaceChildren();
        for (const draft of drafts) {
          if (
            !/^espn-[0-9]+$/.test(draft?.id) ||
            draft?.game?.status !== "final"
          )
            continue;
          const option = document.createElement("option");
          option.value = draft.id;
          option.textContent = `${draft.id} — ${new Date(draft.game.startsAt).toLocaleDateString()}`;
          select.append(option);
        }
        if (drafts.some((d) => d.id === previous)) select.value = previous;
      }
      render();
      if (snapshot.busy || snapshot.connection === "authorizing")
        timer = setTimeout(() => update(), 1000);
    } catch (error) {
      if (token !== version) return;
      snapshot = null;
      open.hidden = true;
      open.removeAttribute("href");
      status.textContent =
        error.message ||
        "Canva status is unavailable. Refresh to recover; no action will be resubmitted.";
      buttons();
    }
  };
  const post = async (path, body) => {
    if (operation) return;
    operation = true;
    ++version;
    clearTimeout(timer);
    buttons();
    status.textContent =
      "Waiting for Canva. A lost response will not be retried automatically…";
    let failureMessage;
    try {
      const data = await request(path, body);
      if (path === "/api/canva/connect" && data.authorizationUrl) {
        if (!canvaUrl(data.authorizationUrl))
          throw new Error("Canva returned an unexpected sign-in address.");
        window.location.assign(data.authorizationUrl);
        return;
      }
    } catch (error) {
      failureMessage = error.message;
      status.textContent =
        "The Canva request was not confirmed. Checking its current status without repeating the action…";
    } finally {
      operation = false;
      await update();
      const record = snapshot?.records.find((r) => r.draftId === select.value);
      if (
        failureMessage &&
        snapshot &&
        !snapshot.busy &&
        !["saved", "copy_ready"].includes(record?.status)
      ) {
        status.textContent = failureMessage;
      }
    }
  };
  editorData?.addEventListener("click", async () => {
    if (operation || !select.value) return;
    const draftId = select.value;
    operation = true;
    buttons();
    editorMessage.textContent =
      "Preparing saved game data. No Canva design will be changed.";
    let url;
    try {
      const data = await request("/api/canva/editor-data", { draftId });
      if (data?.kind !== "jarvis-canva-scorecard" || data.draftId !== draftId)
        throw new Error("The game-data response is invalid.");
      const dateParts =
        /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) ([0-9]{1,2}), ([0-9]{4})$/.exec(
          data.text?.date ?? "",
        );
      const opponent =
        typeof data.text?.nickname === "string"
          ? data.text.nickname
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "")
          : "";
      if (!dateParts || !opponent)
        throw new Error("The game filename could not be prepared.");
      const month = String(
        [
          "JAN",
          "FEB",
          "MAR",
          "APR",
          "MAY",
          "JUN",
          "JUL",
          "AUG",
          "SEP",
          "OCT",
          "NOV",
          "DEC",
        ].indexOf(dateParts[1]) + 1,
      ).padStart(2, "0");
      const gameDate = `${dateParts[3]}-${month}-${dateParts[2].padStart(2, "0")}`;
      const filename = `${gameDate}-celtics-vs-${opponent}-${draftId}-canva.json`;
      url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      editorMessage.textContent =
        "Game data downloaded. Import it in JARVIS Celtics inside a fresh copy of the two-layer Canva template. This action did not create or edit a design.";
    } catch {
      editorMessage.textContent =
        "Game data could not be downloaded. Refresh saved games and try again. No design was changed.";
    } finally {
      if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
      operation = false;
      buttons();
    }
  });
  connect.addEventListener("click", () => post("/api/canva/connect", {}));
  disconnect.addEventListener("click", () => post("/api/canva/disconnect", {}));
  prepare.addEventListener("click", () =>
    post("/api/canva/prepare", { draftId: select.value }),
  );
  refresh.addEventListener("click", () => {
    if (!operation) return update(true);
  });
  select.addEventListener("change", render);
  void update(true);
})();
