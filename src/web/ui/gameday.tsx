import { PublishingPanel } from "./publishing.js";
import { CaptionEditor } from "./caption.js";
import { useRef } from "react";
import type { useGameday } from "./gameday-model.js";
import { gameDate } from "./api.js";

export function Gameday({
  model: m,
}: {
  model: ReturnType<typeof useGameday>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const d = m.draft,
    g = d?.game;
  const b = g && (g.homeTeam.id === "2" ? g.homeTeam : g.awayTeam);
  const opponent = g && (g.homeTeam.id === "2" ? g.awayTeam : g.homeTeam);
  const expired = !!g && Date.parse(g.startsAt) <= Date.now();
  const caption = m.caption.text;
  return (
    <div className="studio page-content gameday-page">
      <header className="page-heading">
        <div>
          <p className="eyebrow">CELTICS HUSTLE / PREGAME</p>
          <h1>Gameday.</h1>
          <p className="subtitle">
            Verify the matchup. Choose a photo. Review your post.
          </p>
        </div>
        <span className="badge">MANUAL PUBLISHING</span>
      </header>
      <div className="studio-layout">
        <div className="studio-controls">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">01 / VERIFIED MATCHUP</p>
                <h2>Select game</h2>
              </div>
            </div>
            <label htmlFor="gameday-game">Gameday matchup</label>
            <select
              id="gameday-game"
              value={m.selected}
              disabled={m.busy || !m.drafts.length}
              onChange={(e) => m.chooseGame(e.target.value)}
            >
              {!m.drafts.length && (
                <option value="">No verified matchup yet</option>
              )}
              {m.drafts.map((d) => (
                <option key={d.id} value={d.id}>
                  {gameDate(d.game.startsAt)} · Celtics{" "}
                  {d.game.homeTeam.id === "2" ? "VS" : "AT"}{" "}
                  {
                    (d.game.homeTeam.id === "2"
                      ? d.game.awayTeam
                      : d.game.homeTeam
                    ).displayName
                  }
                </option>
              ))}
            </select>
            {g && (
              <>
                <div className="match-summary">
                  <span>
                    <b>CELTICS</b>
                    <strong>{b?.record}</strong>
                  </span>
                  <small>{g.homeTeam.id === "2" ? "VS" : "AT"}</small>
                  <span>
                    <b>{opponent?.abbreviation}</b>
                    <strong>{opponent?.record}</strong>
                  </span>
                </div>
                <p>
                  {g.venue} · {g.location}
                  <br />
                  {gameDate(g.startsAt)} ·{" "}
                  {new Date(g.startsAt).toLocaleTimeString("en-US", {
                    timeZone: "America/New_York",
                    hour: "numeric",
                    minute: "2-digit",
                  })}{" "}
                  ET
                </p>
                <p className="microcopy">
                  Verified {new Date(g.verifiedAt).toLocaleString()}. Records
                  are current as listed by ESPN, not predicted at tipoff.
                </p>
                <a
                  className="text-link"
                  href={g.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Review ESPN source ↗
                </a>
              </>
            )}
            {expired && (
              <p className="feedback">
                This matchup has started. Verify the next scheduled game to
                prepare another post.
              </p>
            )}
            <div className="inline-actions">
              <button
                className="button secondary"
                disabled={m.busy}
                onClick={() => void m.verify()}
              >
                Verify next matchup
              </button>
            </div>
            <p className="microcopy">
              Schedule and scoreboard must agree. Changes are checked again
              before preparation and approval. Viewing information appears only
              in the caption.
            </p>
          </section>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">02 / SET THE SCENE</p>
                <h2>Add your Gameday photo</h2>
              </div>
            </div>
            <input
              ref={file}
              className="file-input"
              type="file"
              accept="image/png,image/jpeg,.png,.jpg,.jpeg"
              aria-label="Upload Gameday photo"
              disabled={m.busy || !d || expired || m.review === undefined}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void m.stage(f);
                e.target.value = "";
              }}
            />
            <button
              className="upload-zone"
              disabled={m.busy || !d || expired || m.review === undefined}
              onClick={() => file.current?.click()}
            >
              <strong>{m.photo?.name ?? "Choose a Gameday photo"}</strong>
              <span>PNG or JPEG · up to 10 MB · no filters</span>
            </button>
            <div className="inline-actions">
              <button
                className="button secondary"
                disabled={m.busy || !d || expired}
                onClick={() => void m.findPhotos()}
              >
                Find Gameday photos
              </button>
              {!!m.loaded.length && (
                <button
                  className="button quiet"
                  disabled={m.busy}
                  onClick={m.clearCandidates}
                >
                  Clear Gameday candidates
                </button>
              )}
            </div>
            <p className="microcopy">
              Photos come from the last verified meeting with this opponent, not
              a recent-hours cutoff. Confirm the actual matchup in the original
              post. No match? Upload your own.
            </p>
            {m.previousMeeting && (
              <p className="microcopy">
                Previous meeting: {gameDate(m.previousMeeting.startsAt)} ·{" "}
                {m.previousMeeting.opponent}.{" "}
                <a
                  className="text-link"
                  href={m.previousMeeting.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Verify previous game ↗
                </a>
              </p>
            )}
            {m.previousMeeting === null && (
              <p className="microcopy">
                No previous meeting could be verified in the current or
                preceding NBA season. Upload your own photo.
              </p>
            )}
            <div className="candidate-grid">
              {m.suggestions.map((s) => {
                const p = m.loaded.find((p) => p.suggestion.id === s.id);
                return (
                  <article className="candidate" key={s.id}>
                    {p ? (
                      <>
                        <img
                          src={p.url}
                          alt="Gameday candidate; verify matchup"
                        />
                        <button
                          className="button secondary"
                          disabled={m.busy}
                          onClick={() => m.choosePhoto(p)}
                        >
                          {m.photo?.url === p.url
                            ? "Selected Gameday photo"
                            : "Use Gameday photo"}
                        </button>
                      </>
                    ) : (
                      <button
                        className="button secondary"
                        disabled={m.busy}
                        onClick={() => void m.loadPhoto(s)}
                      >
                        Load Gameday preview
                      </button>
                    )}
                    <p>{s.caption}</p>
                    <a
                      className="text-link"
                      href={s.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Original post ↗
                    </a>
                  </article>
                );
              })}
            </div>
            {m.photo && (
              <button
                className="button quiet"
                disabled={m.busy}
                onClick={m.clearPhoto}
              >
                Clear Gameday photo
              </button>
            )}
            <button
              className="button primary"
              disabled={
                m.busy || !m.photo || !d || expired || m.review === undefined
              }
              onClick={() => void m.mutate("prepare")}
            >
              Prepare Gameday post
            </button>
          </section>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">03 / CAPTION</p>
                <h2>Gameday caption</h2>
              </div>
            </div>
            <CaptionEditor model={m.caption} />
            <button
              className="button secondary"
              disabled={!d}
              onClick={() =>
                void navigator.clipboard
                  .writeText(caption)
                  .catch(() =>
                    window.alert(
                      "Copy is unavailable. Select and copy the caption text.",
                    ),
                  )
              }
            >
              Copy Gameday caption
            </button>
          </section>
        </div>
        <div className="preview-column">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">04 / REVIEW & EXPORT</p>
                <h2>Gameday preview</h2>
              </div>
              <span className="badge">
                {m.review?.status.replaceAll("_", " ") ?? "NO SAVED POST"}
              </span>
            </div>
            <div className="post-canvas">
              {m.photo || m.savedURL ? (
                <img
                  src={m.photo?.url ?? m.savedURL}
                  alt={
                    m.photo
                      ? "Staged Gameday photo; prepare to add artwork"
                      : "Prepared Gameday post"
                  }
                />
              ) : (
                <div className="empty">
                  <strong>Your Gameday post</strong>
                  <p>Select game → add photo → review → export</p>
                </div>
              )}
            </div>
            <div className="preview-meta">
              <span>1080 × 1350</span>
              <span>
                {m.photo
                  ? "PHOTO ONLY · PREPARE TO ADD ARTWORK"
                  : "ORIGINAL CANVA ARTWORK"}
              </span>
            </div>
            <p className="feedback" role="status">
              {m.message}
            </p>
            <div className="review-actions">
              <button
                className="button primary"
                disabled={
                  m.busy ||
                  m.caption.saving ||
                  m.caption.dirty ||
                  !m.review ||
                  !!m.photo ||
                  !m.savedURL ||
                  expired
                }
                onClick={() => void m.mutate("approved")}
              >
                Approve Gameday post
              </button>
              <button
                className="button secondary"
                disabled={
                  m.busy ||
                  m.caption.saving ||
                  m.caption.dirty ||
                  !m.review ||
                  !!m.photo ||
                  !m.savedURL
                }
                onClick={() => void m.mutate("needs_review")}
              >
                Gameday needs review
              </button>
              <button
                className="button quiet"
                disabled={m.busy || m.caption.saving || !d}
                onClick={() => void m.refresh()}
              >
                Refresh Gameday review
              </button>
            </div>
            <PublishingPanel
              base="/api/celtics/gameday"
              id={m.selected}
              review={m.review}
              blocked={
                m.busy ||
                m.caption.saving ||
                m.caption.dirty ||
                !!m.photo ||
                !m.savedURL ||
                expired
              }
            />
            {m.savedURL && !m.photo && (
              <a
                className="button secondary"
                href={m.savedURL}
                download={`celtics-hustle-gameday-${d?.id ?? "post"}.png`}
              >
                Download Gameday PNG
              </a>
            )}
            <p className="microcopy">
              Check both records, opponent, date, venue, ET tipoff, and photo
              crop. Approval and download never publish to Instagram.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
