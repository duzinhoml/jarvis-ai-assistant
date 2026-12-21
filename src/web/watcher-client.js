(() => {
  const byId = (id) => document.getElementById(id);
  const startButton = byId("celtics-watcher-start");
  if (!startButton) return;
  const stopButton = byId("celtics-watcher-stop");
  const refreshButton = byId("celtics-watcher-refresh");
  const statusText = byId("celtics-watcher-status");
  const checkedText = byId("celtics-watcher-checked");
  const readyText = byId("celtics-watcher-ready");
  let snapshot = null;
  let busy = false;
  let foreground = false;
  let active = true;
  let version = 0;
  let timer;
  let controller;

  const readWatcher = (value) => {
    if (
      !value ||
      typeof value.enabled !== "boolean" ||
      typeof value.checking !== "boolean" ||
      (value.lastCheckedAt !== null &&
        (typeof value.lastCheckedAt !== "string" ||
          !Number.isFinite(Date.parse(value.lastCheckedAt)))) ||
      (value.readyDraftId !== null &&
        (typeof value.readyDraftId !== "string" ||
          !/^espn-\d+$/.test(value.readyDraftId))) ||
      typeof value.message !== "string" ||
      value.message.length > 2000
    ) {
      throw new Error("Invalid Celtics watcher status.");
    }
    return value;
  };

  const controls = () => {
    const blocking = busy && foreground;
    startButton.disabled = blocking || !snapshot || snapshot.enabled;
    stopButton.disabled = blocking || !snapshot || !snapshot.enabled;
    refreshButton.disabled = blocking;
  };

  const render = (notice = "") => {
    statusText.textContent = notice || snapshot.message;
    checkedText.textContent = snapshot.lastCheckedAt
      ? `Last completed check: ${new Date(snapshot.lastCheckedAt).toLocaleString()}`
      : "No completed check in this JARVIS session.";
    readyText.textContent = snapshot.readyDraftId
      ? `Saved draft ${snapshot.readyDraftId} is available for photo selection. Confirm the game date; this may be an earlier final. Your current review is not switched automatically.`
      : "No draft is currently marked ready by the watcher. Existing saved drafts remain available.";
    if (snapshot.readyDraftId !== null) {
      window.dispatchEvent(new CustomEvent("jarvis:celtics-draft-ready", {
        detail: { draftId: snapshot.readyDraftId },
      }));
    }
  };

  const fetchStatus = async (signal, action) => {
    const response = await fetch(
      `/api/celtics/watcher${action ? `/${action}` : ""}`,
      {
        method: action ? "POST" : "GET",
        ...(action ? { headers: { "x-jarvis-request": "workflow" } } : {}),
        cache: "no-store",
        credentials: "same-origin",
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      },
    );
    if (!response.ok) throw new Error("Watcher status unavailable.");
    const data = await response.json();
    return readWatcher(data?.watcher);
  };

  const request = async (action, automatic = false) => {
    if (
      !active ||
      (action &&
        (!snapshot ||
          (action === "start" ? snapshot.enabled : !snapshot.enabled)))
    )
      return;
    if (busy) {
      if (automatic || foreground) return;
      controller?.abort();
    }
    clearTimeout(timer);
    const token = ++version;
    const currentController = new AbortController();
    controller = currentController;
    busy = true;
    foreground = !automatic;
    controls();
    if (action)
      statusText.textContent =
        action === "start"
          ? "Enabling the Celtics watcher…"
          : "Stopping the Celtics watcher…";
    try {
      const value = await fetchStatus(currentController.signal, action);
      if (!active || token !== version) return;
      snapshot = value;
      render();
    } catch {
      if (!active || token !== version) return;

      if (action) {
        try {
          const value = await fetchStatus(currentController.signal);
          if (!active || token !== version) return;
          snapshot = value;
          render(
            "The action reply was not confirmed. Current watcher status was reloaded; no action was automatically repeated.",
          );
          return;
        } catch {}
      }
      if (!active || token !== version) return;
      snapshot = null;
      statusText.textContent =
        "Watcher status could not be loaded. Its server state is unknown. Refresh status to retry; manual drafting remains available.";
      checkedText.textContent = "";
      readyText.textContent = "";
    } finally {
      if (controller === currentController) controller = undefined;
      if (active && token === version) {
        busy = false;
        foreground = false;
        controls();
        timer = setTimeout(() => {
          void request(undefined, true);
        }, 5000);
      }
    }
  };

  startButton.addEventListener("click", () => {
    void request("start");
  });
  stopButton.addEventListener("click", () => {
    void request("stop");
  });
  refreshButton.addEventListener("click", () => {
    void request();
  });
  window.addEventListener("pagehide", () => {
    active = false;
    version++;
    clearTimeout(timer);
    controller?.abort();
  });
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    active = true;
    busy = false;
    snapshot = null;
    void request();
  });
  void request();
})();
