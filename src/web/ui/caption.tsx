import { useEffect, useState } from "react";
import { json, post, requireOK, type Review } from "./api.js";
export function useCaption(
  base: string,
  id: string,
  review: Review | null | undefined,
  generated: string,
  blocked: boolean,
  refresh: () => Promise<void>,
  pin: () => void = () => {},
) {
  const [edits, setEdits] = useState<
    Record<string, { text: string; revision: string }>
  >({});
  const [saving, setSaving] = useState(false),
    [message, setMessage] = useState("");
  const entry = edits[id],
    text = entry?.text ?? review?.caption ?? generated;
  const dirty = !!entry && entry.text !== review?.caption;
  useEffect(() => {
    if (!Object.keys(edits).length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edits]);
  const clear = (key: string) =>
    setEdits((old) => {
      const next = { ...old };
      delete next[key];
      return next;
    });
  useEffect(() => {
    if (entry && review && entry.text === review.caption) clear(id);
  }, [id, entry?.text, review?.revision]);
  return {
    text,
    dirty,
    saving,
    message,
    blocked: blocked || !review,
    change: (value: string) => {
      if (blocked || !review || saving) return;
      pin();
      setMessage("");
      if (value === review.caption) clear(id);
      else
        setEdits((old) => ({
          ...old,
          [id]: {
            text: value,
            revision:
              old[id]?.text !== review.caption && old[id]
                ? old[id]!.revision
                : review.revision,
          },
        }));
    },
    reset: () => {
      if (
        !dirty ||
        window.confirm(
          "Discard your unsaved caption edits and use the saved caption?",
        )
      ) {
        clear(id);
        setMessage("");
      }
    },
    save: async () => {
      if (
        !review ||
        !entry ||
        !dirty ||
        saving ||
        blocked ||
        !text.trim() ||
        text.length > 2200
      )
        return;
      setSaving(true);
      setMessage("Saving caption…");
      try {
        const r = await json(
          `${base}/reviews/${id}/caption`,
          post({ caption: entry.text, expectedRevision: entry.revision }),
        );
        if (r.response.status === 409) {
          await refresh();
          setMessage(
            "The saved post changed on another device. Your caption edits are preserved. Copy them or use the saved caption before trying again.",
          );
          return;
        }
        requireOK(r.response);
        await refresh();
        clear(id);
        setMessage(
          "Caption saved. Review and approve this version before publishing.",
        );
      } catch {
        setMessage(
          "Caption save was not confirmed. Your edits are preserved; refresh review before retrying.",
        );
      } finally {
        setSaving(false);
      }
    },
  };
}
export function CaptionEditor({
  model: m,
}: {
  model: ReturnType<typeof useCaption>;
}) {
  return (
    <div className="caption-editor">
      <textarea
        aria-label="Post caption"
        value={m.text}
        maxLength={2200}
        rows={7}
        disabled={m.blocked || m.saving}
        onChange={(event) => m.change(event.target.value)}
      />
      <div className="inline-actions">
        <span className="microcopy">
          {m.text.length}/2200{m.dirty ? " · Unsaved edits" : ""}
        </span>
        <button
          className="button secondary"
          disabled={m.blocked || m.saving || !m.dirty || !m.text.trim()}
          onClick={() => void m.save()}
        >
          Save caption
        </button>
        <button
          className="button quiet"
          disabled={m.saving || !m.dirty}
          onClick={m.reset}
        >
          Use saved caption
        </button>
      </div>
      <p className="microcopy">
        {m.blocked
          ? "Prepare a post and clear staged photo changes to edit its caption."
          : "Caption edits apply to this post. Saving changes requires approval again."}
      </p>
      {m.message && (
        <p role="status" className="feedback">
          {m.message}
        </p>
      )}
    </div>
  );
}
