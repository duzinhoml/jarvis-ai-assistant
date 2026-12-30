import { useCaption } from "./caption.js";
import { useEffect, useRef, useState } from "react";
import {
  json,
  post,
  requireOK,
  readRun,
  readHandoff,
  readDrafts,
  readReview,
  readWatcher,
  readSuggestion,
  readPreview,
  imageBlob,
  imageURL,
} from "./api.js";
import type {
  WorkflowRun,
  Handoff,
  Draft,
  Review,
  Watcher,
  Suggestion,
  Preview,
} from "./api.js";

export function useWorkspace() {
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [message, setMessage] = useState("Connecting to your workspace…");
  const [handoff, setHandoff] = useState<Handoff>();
  const [note, setNote] = useState("");
  const [conflict, setConflict] = useState<Handoff>();
  const [noteMessage, setNoteMessage] = useState("Loading saved handoff…");
  const [saving, setSaving] = useState(false);
  const [noteLoaded, setNoteLoaded] = useState(false);
  const dirty = note !== (handoff?.note?.content ?? "");
  const runRequest = useRef(false);
  const alive = useRef(true);
  async function refreshRun() {
    if (runRequest.current) return;
    runRequest.current = true;
    try {
      const r = await json("/api/run");
      requireOK(r.response);
      const value = readRun(r.data.run);
      if (alive.current) {
        setRun(value);
        setConnected(true);
      }
    } catch {
      if (alive.current) {
        setConnected(false);
        setMessage("Workspace status unavailable. Reconnecting…");
      }
    } finally {
      runRequest.current = false;
    }
  }
  async function loadNote() {
    try {
      const r = await json("/api/handoff");
      requireOK(r.response);
      const value = readHandoff(r.data);
      if (alive.current) {
        setHandoff(value);
        setNote(value.note?.content ?? "");
        setNoteLoaded(true);
        setNoteMessage("Saved on your Mac. Changes stay local until you save.");
      }
    } catch {
      if (alive.current)
        setNoteMessage(
          "Could not load your handoff. Retry when the service is available.",
        );
    }
  }
  useEffect(() => {
    alive.current = true;
    void loadNote();
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const poll = async () => {
      await refreshRun();
      if (!stopped) timer = setTimeout(poll, 1500);
    };
    void poll();
    return () => {
      stopped = true;
      alive.current = false;
      clearTimeout(timer);
    };
  }, []);
  async function prepare() {
    if (
      busy ||
      !connected ||
      run?.status === "running" ||
      goal.trim().length > 300
    )
      return;
    setBusy(true);
    setMessage("Requesting your coding session…");
    try {
      const r = await json(
        "/api/run",
        post(goal.trim() ? { goal: goal.trim() } : {}),
      );
      if (r.response.status === 409) {
        await refreshRun();
        setMessage("Another session is already running.");
        return;
      }
      requireOK(r.response);
      setRun(readRun(r.data.run));
      setMessage("");
    } catch {
      await refreshRun();
      setMessage(
        "The start reply was not confirmed. Status was reloaded; the request was not repeated.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    if (busy || run?.status !== "running") return;
    setBusy(true);
    try {
      const r = await json(`/api/run/${run.id}/cancel`, post());
      if (r.response.status !== 409) requireOK(r.response);
      setMessage("Cancellation requested. Completed actions cannot be undone.");
      await refreshRun();
    } catch {
      setMessage(
        "Cancellation was not confirmed. Check current status before retrying.",
      );
      await refreshRun();
    } finally {
      setBusy(false);
    }
  }
  async function saveNote() {
    if (
      !handoff ||
      saving ||
      conflict ||
      !note.trim() ||
      note.trim().length > 2000
    )
      return;
    setSaving(true);
    try {
      const r = await json(
        "/api/handoff",
        post({ content: note.trim(), expectedRevision: handoff.revision }),
      );
      if (r.response.status === 409) {
        setConflict(readHandoff(r.data));
        setNoteMessage(
          "A newer note was saved on another device. Your edits are preserved.",
        );
        return;
      }
      requireOK(r.response);
      const value = readHandoff(r.data);
      setHandoff(value);
      setNote(value.note?.content ?? "");
      setNoteMessage("Handoff saved. Ready for your next session.");
    } catch {
      // Preserve the local draft and refresh only the revision/conflict snapshot.
      setNoteMessage(
        "Save not confirmed. Your edits are still here. Checking the saved revision…",
      );
      try {
        const r = await json("/api/handoff");
        requireOK(r.response);
        const latest = readHandoff(r.data);
        if (latest.note?.content === note.trim()) {
          setHandoff(latest);
          setNote(latest.note.content);
          setNoteMessage("The saved note matches your edits.");
        } else if (latest.revision !== handoff.revision) {
          setConflict(latest);
          setNoteMessage(
            "The saved note changed. Your edits are preserved; compare before saving.",
          );
        } else
          setNoteMessage(
            "Your edits are not saved. You can retry Save handoff.",
          );
      } catch {
        setNoteMessage(
          "Save outcome is unknown. Your edits are preserved. Retry when connected; revision checks still apply.",
        );
      }
    } finally {
      setSaving(false);
    }
  }
  function useLatest() {
    if (!conflict) return;
    if (
      dirty &&
      !window.confirm(
        "Replace your unsaved handoff with the latest saved version?",
      )
    )
      return;
    setHandoff(conflict);
    setNote(conflict.note?.content ?? "");
    setConflict(undefined);
    setNoteMessage("Latest saved handoff loaded.");
  }
  function keepEdits() {
    if (conflict) {
      setHandoff(conflict);
      setConflict(undefined);
      setNoteMessage(
        "Your edits are retained against the latest revision. Review and save when ready.",
      );
    }
  }
  return {
    run,
    goal,
    setGoal,
    busy,
    connected,
    message,
    prepare,
    cancel,
    note,
    setNote,
    handoff,
    dirty,
    conflict,
    noteMessage,
    saving,
    noteLoaded,
    loadNote,
    saveNote,
    useLatest,
    keepEdits,
  };
}

export type StagedPhoto = {
  blob: Blob;
  url: string;
  name: string;
  origin: "upload" | "instagram";
};
export type LoadedPhoto = {
  suggestion: Suggestion;
  preview: Preview;
  blob: Blob;
  url: string;
};
export function useStudio() {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selected, setSelected] = useState("");
  const [watcher, setWatcher] = useState<Watcher>();
  const [watcherError, setWatcherError] = useState("");
  const [watcherBusy, setWatcherBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Loading saved games…");
  const [review, setReview] = useState<Review | null>();
  const [savedURL, setSavedURL] = useState("");
  const [photo, setPhoto] = useState<StagedPhoto>();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [loaded, setLoaded] = useState<LoadedPhoto[]>([]);
  const [photoMessage, setPhotoMessage] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftRunId, setDraftRunId] = useState("");
  const [draftsError, setDraftsError] = useState(false);
  const version = useRef(0);
  const active = useRef(true);
  const controller = useRef<AbortController | undefined>(undefined);
  const urls = useRef(new Set<string>());
  const ids = useRef(new Set<string>());
  const syncing = useRef(false);
  const selectedRef = useRef("");
  const followLatest = useRef(true);
  const mutation = useRef(false);
  const watcherLock = useRef(false);
  const watcherVersion = useRef(0);
  const savedURLRef = useRef("");
  const draftingRef = useRef(false);
  const draft = drafts.find((d) => d.id === selected);
  const ownURL = (url: string) => {
    urls.current.add(url);
    return url;
  };
  const release = (url: string) => {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  };
  async function syncDrafts(initial = false) {
    if (syncing.current) return;
    syncing.current = true;
    try {
      const r = await json("/api/celtics/drafts");
      requireOK(r.response);
      const values = readDrafts(r.data.drafts);
      if (!active.current) return;
      ids.current = new Set(values.map((d) => d.id));
      setDrafts((previous) => {
        // Keep the selected game's snapshot stable until the user explicitly opens it again.
        const map = new Map(previous.map((d) => [d.id, d]));
        for (const d of values) if (!map.has(d.id)) map.set(d.id, d);
        return [...map.values()].sort(
          (a, b) => Date.parse(b.game.startsAt) - Date.parse(a.game.startsAt),
        );
      });
      setDraftsError(false);
      if (initial && !selectedRef.current && values[0]) {
        selectedRef.current = values[0].id;
        setSelected(values[0].id);
      }
      if (initial)
        setMessage(
          values.length
            ? "Choose a game, add a photo, and prepare your post."
            : "No saved games yet. Verify a final or enable the watcher.",
        );
    } catch {
      if (active.current) {
        setDraftsError(true);
        if (initial)
          setMessage(
            "Saved games could not be loaded. Retry without losing staged work.",
          );
      }
    } finally {
      syncing.current = false;
    }
  }
  async function refreshWatcher() {
    if (watcherLock.current) return;
    watcherLock.current = true;
    const token = watcherVersion.current;
    try {
      const r = await json("/api/celtics/watcher");
      requireOK(r.response);
      const value = readWatcher(r.data.watcher);
      if (!active.current || token !== watcherVersion.current) return;
      setWatcher(value);
      setWatcherError("");
      if (value.readyDraftId && !ids.current.has(value.readyDraftId))
        await syncDrafts();
    } catch {
      if (active.current && token === watcherVersion.current)
        setWatcherError(
          "Watcher status unavailable. Retrying automatically; server state is unknown.",
        );
    } finally {
      watcherLock.current = false;
    }
  }
  useEffect(() => {
    active.current = true;
    void syncDrafts(true);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await refreshWatcher();
      if (!stopped) timer = setTimeout(poll, 5000);
    };
    void poll();
    return () => {
      stopped = true;
      active.current = false;
      version.current++;
      controller.current?.abort();
      clearTimeout(timer);
      for (const url of urls.current) URL.revokeObjectURL(url);
    };
  }, []);
  async function loadReview(id: string, token: number) {
    const r = await json(`/api/celtics/reviews/${id}`);
    requireOK(r.response);
    const value = readReview(r.data.review, id);
    if (!active.current || token !== version.current) return;
    if (savedURLRef.current) release(savedURLRef.current);
    savedURLRef.current = "";
    setSavedURL("");
    setReview(value);
    if (!value) {
      return;
    }
    const blob = await imageBlob(
      `/api/celtics/reviews/${id}/images/${value.imageSha256}.png`,
    );
    const url = await imageURL(blob, 1080, 1350);
    if (!active.current || token !== version.current) {
      URL.revokeObjectURL(url);
      return;
    }
    if (savedURLRef.current) release(savedURLRef.current);
    savedURLRef.current = ownURL(url);
    setSavedURL(url);
  }
  useEffect(() => {
    if (!selected) return;
    const token = ++version.current;
    setReview(undefined);
    setSavedURL("");
    setBusy(true);
    mutation.current = true;
    void loadReview(selected, token)
      .catch(() => {
        if (active.current && token === version.current)
          setMessage(
            "Review or image could not be loaded. Retry before approving; staged work is preserved.",
          );
      })
      .finally(() => {
        if (active.current && token === version.current) {
          mutation.current = false;
          setBusy(false);
        }
      });
  }, [selected]);
  function chooseGame(id: string, automatic = false) {
    if (
      mutation.current ||
      caption.saving ||
      !ids.current.has(id) ||
      id === selected
    )
      return;
    if (
      automatic &&
      (caption.dirty || photo || suggestions.length || loaded.length)
    )
      return;
    if (
      photo &&
      !window.confirm(
        "Switch games and clear the staged photo? Your saved post will not change.",
      )
    )
      return;
    followLatest.current = automatic || id === drafts[0]?.id;
    version.current++;
    controller.current?.abort();
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
    savedURLRef.current = "";
    setPhoto(undefined);
    setLoaded([]);
    setSuggestions([]);
    setPhotoMessage("");
    setSavedURL("");
    setMessage("Selected game loaded.");
    selectedRef.current = id;
    setSelected(id);
  }
  useEffect(() => {
    const latest = drafts[0];
    if (
      !active.current ||
      !followLatest.current ||
      busy ||
      mutation.current ||
      !latest ||
      latest.id === selectedRef.current
    )
      return;
    chooseGame(latest.id, true);
  }, [drafts, busy, selected]);
  async function watcherAction(action: "start" | "stop") {
    if (watcherBusy) return;
    setWatcherBusy(true);
    watcherVersion.current++;
    // Wait-free mutation: supersede a stale status read in the UI with a newer read afterward.
    try {
      const r = await json(`/api/celtics/watcher/${action}`, post());
      requireOK(r.response);
      setWatcher(readWatcher(r.data.watcher));
      setWatcherError("");
    } catch {
      setWatcherError(
        "Action reply not confirmed. Checking current status; the action will not be repeated.",
      );
    } finally {
      setWatcherBusy(false);
      await refreshWatcher();
    }
  }
  async function stage(file: File) {
    if (mutation.current || !draft || review === undefined) return;
    const type = /\.png$/i.test(file.name)
      ? "image/png"
      : /\.jpe?g$/i.test(file.name)
        ? "image/jpeg"
        : null;
    if (
      !type ||
      (file.type && file.type !== type) ||
      !file.size ||
      file.size > 10485760
    ) {
      setPhotoMessage(
        "Choose a PNG or JPEG up to 10 MB. Your current selection is preserved.",
      );
      return;
    }
    const token = version.current;
    mutation.current = true;
    setBusy(true);
    try {
      const url = await imageURL(file);
      if (token !== version.current || !active.current) {
        URL.revokeObjectURL(url);
        return;
      }
      releaseStaged();
      followLatest.current = false;
      setPhoto({
        blob: file.type ? file : new Blob([file], { type }),
        url: ownURL(url),
        name: file.name,
        origin: "upload",
      });
      setPhotoMessage("Photo staged. Prepare the post to apply the scorecard.");
    } catch {
      setPhotoMessage(
        "This image could not be decoded. Choose another PNG or JPEG.",
      );
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  function releaseStaged() {
    if (
      photo &&
      (photo.origin === "upload" || !loaded.some((p) => p.url === photo.url))
    )
      release(photo.url);
  }
  function clearPhoto() {
    releaseStaged();
    setPhoto(undefined);
    setPhotoMessage("Photo cleared. Your saved post is unchanged.");
  }
  async function findPhotos() {
    if (mutation.current || !draft) return;
    followLatest.current = false;
    mutation.current = true;
    setBusy(true);
    setPhotoMessage("Finding photos from @celtics…");
    try {
      const r = await json(
        `/api/celtics/photos/${draft.id}/suggestions`,
        post(),
        60000,
      );
      requireOK(r.response);
      if (
        r.data.status !== "available" ||
        !Array.isArray(r.data.suggestions) ||
        r.data.suggestions.length > 40
      )
        throw new Error();
      const values = r.data.suggestions.map((s: unknown) =>
        readSuggestion(s, draft.id),
      );
      if (new Set(values.map((s: Suggestion) => s.id)).size !== values.length)
        throw new Error();
      setSuggestions(values);
      setPhotoMessage(
        values.length
          ? "Check each photo and original post. Time and caption are clues, not verified game identity."
          : "No recent photo candidates for this game. Upload your own photo.",
      );
    } catch {
      setPhotoMessage(
        "Photos could not be found. Retry or upload your own game photo.",
      );
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  async function loadPhoto(suggestion: Suggestion) {
    if (
      mutation.current ||
      caption.saving ||
      !draft ||
      loaded.some((p) => p.suggestion.id === suggestion.id)
    )
      return;
    if (loaded.length >= 8) {
      setPhotoMessage(
        "Eight previews are loaded. Clear candidate previews to load more.",
      );
      return;
    }
    mutation.current = true;
    setBusy(true);
    setPhotoMessage("Loading photo preview…");
    try {
      const r = await json(
        `/api/celtics/photos/${draft.id}/previews/${suggestion.id}`,
        post(),
        60000,
      );
      requireOK(r.response);
      if (r.data.status !== "available") throw new Error();
      const preview = readPreview(r.data.preview, draft.id);
      const blob = await imageBlob(
        `/api/celtics/photos/${draft.id}/images/${preview.id}.png`,
      );
      if (
        loaded.reduce((sum, p) => sum + p.blob.size, 0) + blob.size >
        41943040
      )
        throw new Error();
      const url = ownURL(await imageURL(blob, preview.width, preview.height));
      setLoaded((previous) => [
        ...previous,
        { suggestion, preview, blob, url },
      ]);
      setPhotoMessage(
        "Preview loaded. Confirm the game before using this photo.",
      );
    } catch {
      setPhotoMessage(
        "Photo preview could not be loaded. Retry or upload a photo.",
      );
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  function choosePhoto(p: LoadedPhoto) {
    if (mutation.current || p.preview.draftId !== selected) return;
    releaseStaged();
    setPhoto({
      blob: p.blob,
      url: p.url,
      name: "Selected @celtics photo",
      origin: "instagram",
    });
    setPhotoMessage(
      "Photo staged. Prepare the scorecard, then check the crop.",
    );
  }
  function clearCandidates() {
    for (const p of loaded) if (photo?.url !== p.url) release(p.url);
    // A selected PNG remains owned until cleared, even if its card is removed.
    setLoaded([]);
    setSuggestions([]);
  }
  async function refreshReview() {
    if (mutation.current || !draft) return;
    mutation.current = true;
    setBusy(true);
    const token = version.current;
    if (savedURL) release(savedURL);
    setSavedURL("");
    try {
      await loadReview(draft.id, token);
      setMessage("Saved review refreshed. Your staged photo is preserved.");
    } catch {
      setReview(undefined);
      setMessage("Review refresh failed. Your staged photo is still here.");
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }
  async function mutate(
    action: "prepare" | "approved" | "needs_review" | "import",
    file?: File,
  ) {
    if (
      mutation.current ||
      caption.saving ||
      ((action === "approved" || action === "needs_review") && caption.dirty) ||
      !draft ||
      review === undefined ||
      (action === "prepare" && !photo) ||
      ((action === "approved" || action === "needs_review") &&
        (!review || photo || (action === "approved" && !savedURL)))
    )
      return;
    if (
      action === "import" &&
      (!file ||
        !/\.png$/i.test(file.name) ||
        (file.type && file.type !== "image/png") ||
        !file.size ||
        file.size > 10485760)
    ) {
      setMessage("Choose a finished PNG up to 10 MB.");
      return;
    }
    const id = draft.id;
    const token = version.current;
    const expectedRevision = review?.revision ?? null;
    const abort = new AbortController();
    controller.current = abort;
    followLatest.current = false;
    mutation.current = true;
    setBusy(true);
    setMessage(
      action === "prepare"
        ? "Preparing your scorecard…"
        : "Saving your review…",
    );
    try {
      const binary =
        action === "prepare"
          ? photo!.blob
          : action === "import"
            ? file
            : undefined;
      const r = await json(
        `/api/celtics/reviews/${id}/${action === "prepare" ? "render" : action === "import" ? "image" : "decision"}`,
        binary
          ? {
              method: "POST",
              signal: abort.signal,
              headers: {
                "x-jarvis-request": "workflow",
                "x-jarvis-review-revision": expectedRevision ?? "none",
                "Content-Type":
                  action === "import"
                    ? "image/png"
                    : binary.type || "image/jpeg",
              },
              body: binary,
            }
          : {
              ...post({ status: action, expectedRevision }),
              signal: abort.signal,
            },
        60000,
      );
      if (r.response.status === 409) {
        if (r.data.status === "conflict") {
          await loadReview(id, token);
          setMessage(
            "Another device changed this review. Latest saved post loaded; your staged photo is preserved. Inspect before retrying.",
          );
        } else
          setMessage(
            "A photo is already being rendered. Wait and refresh review before retrying.",
          );
        return;
      }
      requireOK(r.response);
      if (!["saved", "existing"].includes(r.data.status)) throw new Error();
      readReview(r.data.review, id);
      await loadReview(id, token);
      if (action === "prepare" || action === "import") clearPhoto();
      setMessage(
        action === "prepare" || action === "import"
          ? r.data.status === "existing"
            ? "Identical post already saved. Its decision was preserved."
            : "Post prepared. Review the saved image and caption before approving. Nothing was published."
          : "Decision saved. Posting to Instagram remains manual.",
      );
    } catch {
      try {
        await loadReview(id, token);
      } catch {
        setReview(undefined);
      }
      setMessage(
        "Request outcome not confirmed. Saved state was rechecked; your staged photo is preserved and no request was repeated.",
      );
    } finally {
      if (controller.current === abort) controller.current = undefined;
      mutation.current = false;
      setBusy(false);
    }
  }
  async function verifyLatest() {
    if (draftingRef.current) return;
    draftingRef.current = true;
    setDrafting(true);
    const id = crypto.randomUUID();
    setDraftRunId(id);
    try {
      const r = await json("/api/celtics/run", {
        ...post(),
        headers: { "x-jarvis-request": "workflow", "x-jarvis-run-id": id },
      });
      if (r.response.status === 409) {
        setMessage("A draft verification is already running.");
        draftingRef.current = false;
        setDrafting(false);
        return;
      }
      requireOK(r.response);
    } catch {
      setMessage(
        "Draft request reply not confirmed. Checking that request without repeating it.",
      );
    }
  }
  useEffect(() => {
    if (!drafting || !draftRunId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const r = await json(`/api/celtics/run/${draftRunId}`);
        requireOK(r.response);
        const run = r.data.run;
        if (
          !run ||
          !["running", "completed", "failed", "cancelled"].includes(run.status)
        )
          throw new Error();
        if (stopped) return;
        if (run.status !== "running") {
          setMessage(
            run.outcome?.status === "created" ||
              run.outcome?.status === "existing"
              ? "Verified game available. Select it from the game list."
              : (run.message ??
                  "Final score could not be confirmed. Existing drafts are unchanged."),
          );
          draftingRef.current = false;
          setDrafting(false);
          await syncDrafts();
          return;
        }
      } catch {
        if (!stopped) {
          setMessage(
            "Draft status unavailable. Request will not be repeated. Retry verification after checking saved games.",
          );
          draftingRef.current = false;
          setDrafting(false);
          return;
        }
      }
      if (!stopped) timer = setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [drafting, draftRunId]);
  async function cancelDraft() {
    try {
      const r = await json(`/api/celtics/run/${draftRunId}/cancel`, post());
      if (r.response.status !== 409) requireOK(r.response);
      setMessage(
        "Cancellation requested. A draft may already have been saved.",
      );
    } catch {
      setMessage(
        "Cancellation not confirmed. Check saved games before retrying.",
      );
    }
  }
  const caption = useCaption(
    "/api/celtics",
    selected,
    review,
    draft?.caption ?? "",
    busy || !!photo,
    async () => {
      await loadReview(selected, version.current);
    },
    () => {
      followLatest.current = false;
    },
  );
  return {
    caption,
    drafts,
    selected,
    draft,
    chooseGame,
    watcher,
    watcherError,
    watcherBusy,
    watcherAction,
    refreshWatcher,
    syncDrafts,
    draftsError,
    busy,
    message,
    review,
    savedURL,
    photo,
    stage,
    clearPhoto,
    suggestions,
    loaded,
    photoMessage,
    findPhotos,
    loadPhoto,
    choosePhoto,
    clearCandidates,
    mutate,
    refreshReview,
    drafting,
    verifyLatest,
    cancelDraft,
  };
}
