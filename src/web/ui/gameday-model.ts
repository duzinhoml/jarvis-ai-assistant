import { useCaption } from "./caption.js";
import { useEffect, useRef, useState } from "react";
import {
  json,
  post,
  requireOK,
  readReview,
  readSuggestion,
  readPreview,
  imageBlob,
  imageURL,
} from "./api.js";
import type { Review, Suggestion } from "./api.js";
import { parseGamedayDraft } from "../../celtics/gameday/validation.js";
import type { PreviousMeetingSummary } from "../../celtics/gameday/photos.js";
import type { GamedayDraft } from "../../celtics/gameday/types.js";

const base = "/api/celtics/gameday";
type Photo = { blob: Blob; url: string; name: string };
type Candidate = { suggestion: Suggestion; blob: Blob; url: string };
function readDraft(value: unknown) {
  const d = parseGamedayDraft(value);
  if (!d) throw new Error("Invalid Gameday draft.");
  return d;
}
export function useGameday() {
  const [drafts, setDrafts] = useState<GamedayDraft[]>([]);
  const [selected, setSelected] = useState("");
  const [review, setReview] = useState<Review | null | undefined>();
  const [savedURL, setSavedURL] = useState("");
  const [photo, setPhoto] = useState<Photo>();
  const [previousMeeting, setPreviousMeeting] =
    useState<PreviousMeetingSummary | null>();
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [loaded, setLoaded] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    "Verify the next Celtics matchup to begin.",
  );
  const lock = useRef(false),
    urls = useRef(new Set<string>()),
    alive = useRef(true);
  const draft = drafts.find((d) => d.id === selected);
  const own = (url: string) => {
    urls.current.add(url);
    return url;
  };
  const release = (url: string) => {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  };
  const clearPhotos = () => {
    for (const p of loaded) release(p.url);
    if (photo) release(photo.url);
    setLoaded([]);
    setSuggestions([]);
    setPreviousMeeting(undefined);
    setPhoto(undefined);
  };
  async function loadReview(id: string) {
    const r = await json(`${base}/reviews/${id}`);
    requireOK(r.response);
    const value = readReview(r.data.review, id);
    let url = "";
    if (value)
      url = own(
        await imageURL(
          await imageBlob(
            `${base}/reviews/${id}/images/${value.imageSha256}.png`,
          ),
          1080,
          1350,
        ),
      );
    if (!alive.current) {
      if (url) release(url);
      return;
    }
    if (savedURL) release(savedURL);
    setReview(value);
    setSavedURL(url);
  }
  async function run(action: () => Promise<void>, failureMessage?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await action();
    } catch {
      if (alive.current)
        setMessage(
          failureMessage ??
            "The request could not be confirmed. Refresh saved review before retrying; your staged photo is preserved.",
        );
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current = true;
    void run(async () => {
      const r = await json(`${base}/drafts`);
      requireOK(r.response);
      if (!Array.isArray(r.data.drafts) || r.data.drafts.length > 200)
        throw new Error();
      const values: GamedayDraft[] = r.data.drafts.map(readDraft);
      if (new Set(values.map((d) => d.id)).size !== values.length)
        throw new Error();
      if (!alive.current) return;
      setDrafts(values);
      const next =
        values
          .filter((d) => Date.parse(d.game.startsAt) > Date.now())
          .sort(
            (a, b) => Date.parse(a.game.startsAt) - Date.parse(b.game.startsAt),
          )[0] ?? values[0];
      if (next) {
        setSelected(next.id);
        await loadReview(next.id);
      }
    });
    return () => {
      alive.current = false;
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current.clear();
    };
  }, []);
  const verify = () =>
    run(async () => {
      setMessage(
        "Checking the Celtics schedule, records, venue, and ET tipoff…",
      );
      const r = await json(`${base}/verify`, post(), 35000);
      requireOK(r.response);
      if (r.data.status !== "verified") {
        setMessage(
          "The next matchup could not be verified. No game details were guessed. Try again when ESPN confirms them.",
        );
        return;
      }
      const next = readDraft(r.data.draft);
      setDrafts((previous) => [
        next,
        ...previous.filter((d) => d.id !== next.id),
      ]);
      if (selected && selected !== next.id && photo) {
        setMessage(
          "The next matchup is now in the list. Your selected game and staged photo are unchanged.",
        );
        return;
      }
      if (selected !== next.id) clearPhotos();
      setSelected(next.id);
      await loadReview(next.id);
      setMessage(
        "Matchup verified. Choose a photo and confirm it belongs to this matchup before preparing.",
      );
    });
  const chooseGame = (id: string) => {
    if (
      lock.current ||
      caption.saving ||
      id === selected ||
      !drafts.some((d) => d.id === id)
    )
      return;
    if (
      photo &&
      !window.confirm("Switch Gameday games and discard this staged photo?")
    )
      return;
    void run(async () => {
      clearPhotos();
      setSelected(id);
      setReview(undefined);
      setSavedURL("");
      await loadReview(id);
      setMessage(
        "Game selected. Verify again before preparing a current post.",
      );
    });
  };
  const stage = (file: File) =>
    run(async () => {
      if (
        !draft ||
        !["image/png", "image/jpeg"].includes(file.type) ||
        !file.size ||
        file.size > 10485760
      ) {
        setMessage("Choose a PNG or JPEG photo up to 10 MB.");
        return;
      }
      const url = own(await imageURL(file));
      if (photo && !loaded.some((p) => p.url === photo.url)) release(photo.url);
      setPhoto({ blob: file, url, name: file.name });
      setMessage(
        "Photo staged. Check the game and crop, then prepare the post.",
      );
    });
  const findPhotos = () =>
    run(async () => {
      if (!draft) return;
      setMessage(
        "Finding the previous meeting and searching @celtics posts from that game…",
      );
      const r = await json(
        `${base}/photos/${draft.id}/suggestions`,
        post(),
        65000,
      );
      requireOK(r.response);
      if (
        r.data.status !== "available" ||
        !Array.isArray(r.data.suggestions) ||
        r.data.suggestions.length > 40
      )
        throw new Error();
      const values = r.data.suggestions.map((v: unknown) =>
        readSuggestion(v, draft.id),
      );
      if (new Set(values.map((v: Suggestion) => v.id)).size !== values.length)
        throw new Error();
      const meeting = r.data.previousMeeting;
      if (
        meeting !== null &&
        (!meeting ||
          typeof meeting.gameId !== "string" ||
          !/^\d+$/.test(meeting.gameId) ||
          typeof meeting.startsAt !== "string" ||
          !Number.isFinite(Date.parse(meeting.startsAt)) ||
          Date.parse(meeting.startsAt) >= Date.now() ||
          meeting.sourceUrl !==
            `https://www.espn.com/nba/game/_/gameId/${meeting.gameId}` ||
          typeof meeting.opponent !== "string" ||
          !meeting.opponent ||
          meeting.opponent.length > 150)
      )
        throw new Error();
      setPreviousMeeting(meeting);
      setSuggestions(values);
      setMessage(
        values.length
          ? "Photos are from the previous meeting’s posting window. Inspect the original post to confirm the actual photo belongs to that game."
          : "No photos from the previous meeting were returned. Upload your own photo; no recent-game substitute was selected.",
      );
    }, "Photos from the previous meeting could not be retrieved. The history source may be unavailable or its search limit was reached. Upload your own photo; no recent-game substitute was selected.");
  const loadPhoto = (s: Suggestion) =>
    run(async () => {
      if (
        !draft ||
        s.draftId !== draft.id ||
        loaded.some((p) => p.suggestion.id === s.id)
      )
        return;
      if (loaded.length >= 8) {
        setMessage(
          "Clear candidate previews before loading more than eight photos.",
        );
        return;
      }
      const r = await json(
        `${base}/photos/${draft.id}/previews/${s.id}`,
        post(),
        65000,
      );
      requireOK(r.response);
      if (r.data.status !== "available") throw new Error();
      const p = readPreview(r.data.preview, draft.id);
      const blob = await imageBlob(
        `${base}/photos/${draft.id}/images/${p.id}.png`,
      );
      if (loaded.reduce((n, p) => n + p.blob.size, 0) + blob.size > 41943040)
        throw new Error();
      const url = own(await imageURL(blob, p.width, p.height));
      setLoaded((previous) => [...previous, { suggestion: s, blob, url }]);
      setMessage(
        "Preview loaded. Confirm the matchup before selecting this photo.",
      );
    });
  const choosePhoto = (p: Candidate) => {
    if (lock.current || caption.saving || p.suggestion.draftId !== selected)
      return;
    if (photo && !loaded.some((v) => v.url === photo.url)) release(photo.url);
    setPhoto({ blob: p.blob, url: p.url, name: "Selected @celtics photo" });
    setMessage("Photo staged. Prepare to add your Gameday artwork.");
  };
  const clearPhoto = () => {
    if (lock.current) return;
    if (photo && !loaded.some((p) => p.url === photo.url)) release(photo.url);
    setPhoto(undefined);
  };
  const clearCandidates = () => {
    if (lock.current) return;
    for (const p of loaded) if (photo?.url !== p.url) release(p.url);
    setLoaded([]);
    setSuggestions([]);
  };
  const refresh = () =>
    run(async () => {
      if (draft) {
        await loadReview(draft.id);
        setMessage("Saved review refreshed. Your staged photo is preserved.");
      }
    });
  const mutate = (action: "prepare" | "approved" | "needs_review") =>
    run(async () => {
      if (caption.saving || (action !== "prepare" && caption.dirty)) return;
      if (
        !draft ||
        review === undefined ||
        (action === "prepare" ? !photo : !review || !!photo || !savedURL)
      )
        return;
      const headers = {
        "x-jarvis-request": "workflow",
        "x-jarvis-game-revision": draft.revision,
      };
      setMessage(
        action === "prepare"
          ? "Rechecking game details and preparing your post…"
          : "Saving your review decision…",
      );
      try {
        const r = await json(
          `${base}/reviews/${draft.id}/${action === "prepare" ? "render" : "decision"}`,
          action === "prepare"
            ? {
                method: "POST",
                headers: {
                  ...headers,
                  "Content-Type": photo!.blob.type,
                  "x-jarvis-review-revision": review?.revision ?? "none",
                },
                body: photo!.blob,
              }
            : {
                ...post({ status: action, expectedRevision: review!.revision }),
                headers: { ...headers, "Content-Type": "application/json" },
              },
          65000,
        );
        if (r.response.status === 409) {
          if (r.data.status === "game_changed") {
            if (r.data.draft) {
              const changed = readDraft(r.data.draft);
              setDrafts((old) =>
                old.map((d) => (d.id === changed.id ? changed : d)),
              );
            }
            setMessage(
              "Game details changed or this matchup is no longer upcoming. Verify again, then prepare and review a new post. Your photo is preserved.",
            );
          } else {
            await loadReview(draft.id);
            setMessage(
              "Review changed or preparation is busy. Saved state reloaded; your photo is preserved. Inspect before retrying.",
            );
          }
          return;
        }
        requireOK(r.response);
        if (!["saved", "existing"].includes(r.data.status)) throw new Error();
        readReview(r.data.review, draft.id);
        await loadReview(draft.id);
        if (action === "prepare") {
          if (photo && !loaded.some((p) => p.url === photo.url))
            release(photo.url);
          setPhoto(undefined);
        }
        setMessage(
          action === "prepare"
            ? "Gameday post prepared. Review the image and caption. Nothing was published."
            : "Decision saved. Export and publish manually when ready.",
        );
      } catch {
        try {
          await loadReview(draft.id);
        } catch {
          setReview(undefined);
          setSavedURL("");
        }
        setMessage(
          "Outcome not confirmed. Saved review was rechecked; your photo is preserved. No request was automatically repeated.",
        );
      }
    });
  const caption = useCaption(
    base,
    selected,
    review,
    draft?.caption ?? "",
    busy || !!photo,
    async () => {
      await loadReview(selected);
    },
  );
  return {
    caption,
    drafts,
    draft,
    selected,
    review,
    savedURL,
    photo,
    suggestions,
    previousMeeting,
    loaded,
    busy,
    message,
    verify,
    chooseGame,
    stage,
    findPhotos,
    loadPhoto,
    choosePhoto,
    clearPhoto,
    clearCandidates,
    refresh,
    mutate,
  };
}
