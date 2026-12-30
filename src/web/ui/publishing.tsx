import { useEffect, useRef, useState } from "react";
import { json, post, requireOK, type Review } from "./api.js";
import type { Publication } from "../../instagram/publishing/service.js";
type State = {
  configured: boolean;
  busy: boolean;
  publication: Publication | null;
  account: string;
  simulated?: boolean;
};
function readState(value: unknown, id: string): State {
  const v = value as State,
    p = v?.publication;
  if (
    !v ||
    typeof v.configured !== "boolean" ||
    typeof v.busy !== "boolean" ||
    v.account !== "celticshustle" ||
    (p !== null &&
      (!p ||
        p.draftId !== id ||
        ![
          "preparing",
          "publishing",
          "published",
          "failed",
          "uncertain",
        ].includes(p.status) ||
        typeof p.message !== "string" ||
        typeof p.revision !== "string" ||
        !/^[a-f0-9]{64}$/.test(p.revision) ||
        (p.permalink !== null &&
          (typeof p.permalink !== "string" ||
            !/^https:\/\/www\.instagram\.com\/(p|reel)\/[A-Za-z0-9_-]+\/$/.test(
              p.permalink,
            )))))
  )
    throw new Error("Invalid publishing status.");
  return v;
}
export function PublishingPanel({
  base,
  id,
  review,
  blocked,
}: {
  base: string;
  id: string;
  review: Review | null | undefined;
  blocked: boolean;
}) {
  const [state, setState] = useState<State>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const current = useRef(id);
  current.current = id;
  const action = useRef(false),
    reading = useRef(false),
    epoch = useRef(0);
  const poll = async () => {
    if (!id || reading.current) return;
    reading.current = true;
    const token = epoch.current;
    try {
      const r = await json(`${base}/publishing/${id}`);
      requireOK(r.response);
      const value = readState(r.data, id);
      if (current.current === id && token === epoch.current) {
        setState(value);
        setError((previous) =>
          previous.startsWith("Publishing status is unavailable.") ||
          value.publication
            ? ""
            : previous,
        );
      }
    } catch {
      if (current.current === id)
        setError(
          "Publishing status is unavailable. No publishing request was repeated.",
        );
    } finally {
      reading.current = false;
    }
  };
  useEffect(() => {
    setState(undefined);
    setError("");
    epoch.current++;
    let done = false,
      timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await poll();
      if (!done) timer = setTimeout(tick, 5000);
    };
    void tick();
    return () => {
      done = true;
      epoch.current++;
      clearTimeout(timer);
    };
  }, [id, base]);
  const publication = state?.publication,
    locked =
      publication &&
      ["preparing", "publishing", "uncertain", "published"].includes(
        publication.status,
      );
  const run = async (operation: "start" | "retry" | "check") => {
    if (action.current || !id) return;
    if (
      operation !== "check" &&
      (!review ||
        review.status !== "approved" ||
        blocked ||
        !state?.configured ||
        locked ||
        !window.confirm(
          "Publish this saved, approved image and caption to @celticshustle now? This will create a public Instagram post. Nothing can be undone from JARVIS.",
        ))
    )
      return;
    action.current = true;
    setBusy(true);
    epoch.current++;
    setError("");
    try {
      const r = await json(
        `${base}/publishing/${id}/${operation}`,
        post(
          operation === "check"
            ? undefined
            : {
                expectedRevision: review!.revision,
                confirmation: "publish_to_celticshustle",
              },
        ),
      );
      requireOK(r.response);
    } catch {
      setError(
        "The action reply was not confirmed. Refresh publishing status and inspect Instagram before retrying; this request was not repeated.",
      );
    } finally {
      action.current = false;
      setBusy(false);
      await poll();
    }
  };
  return (
    <section className="publish-panel" aria-label="Instagram publishing">
      <p className="eyebrow">MANUAL / INSTAGRAM</p>
      <h3>Publish to @celticshustle</h3>
      <p className="microcopy">
        Only this explicit action publishes. Your approved post is converted to
        JPEG and temporarily uploaded to Cloudinary for Instagram to fetch.
        JARVIS stays on your Mac. Approval and download do not publish.
      </p>
      {state?.simulated && (
        <p className="feedback">
          Preview simulation only. No image upload or Instagram post is sent.
        </p>
      )}
      {!state?.configured && (
        <p className="feedback">
          {state
            ? "Publishing needs private Instagram and Cloudinary configuration. You can still download the PNG and copy the caption."
            : "Loading publishing status…"}
        </p>
      )}
      {publication && (
        <p role="status" className="feedback">
          {publication.message}
        </p>
      )}
      {error && (
        <p role="status" className="feedback">
          {error}
        </p>
      )}
      <div className="inline-actions">
        <button
          className="button primary"
          disabled={
            busy ||
            blocked ||
            !state?.configured ||
            state.busy ||
            !!locked ||
            !review ||
            review.status !== "approved"
          }
          onClick={() =>
            void run(publication?.status === "failed" ? "retry" : "start")
          }
        >
          {publication?.status === "published"
            ? "Published to Instagram"
            : publication?.status === "failed"
              ? "Retry publishing explicitly"
              : "Publish to Instagram"}
        </button>
        <button
          className="button quiet"
          disabled={busy}
          onClick={() =>
            void (publication?.status === "uncertain" ? run("check") : poll())
          }
        >
          Check publishing status
        </button>
        {publication?.permalink && (
          <a
            className="text-link"
            href={publication.permalink}
            target="_blank"
            rel="noopener noreferrer"
          >
            View Instagram post ↗
          </a>
        )}
      </div>
      <p className="microcopy">
        Save caption edits and approve the saved image before publishing. After
        an uncertain result, publishing stays blocked until status is resolved.
        A successfully published game cannot be sent again from JARVIS. Check Instagram first if you previously posted this draft manually.
      </p>
    </section>
  );
}
