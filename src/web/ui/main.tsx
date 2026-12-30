import { PublishingPanel } from "./publishing.js";
import { CaptionEditor } from "./caption.js";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useWorkspace, useStudio } from "./model.js";
import { gameDate, gameLabel } from "./api.js";
import "./style.css";
import { useGameday } from "./gameday-model.js";
import { Gameday } from "./gameday.js";

type IconName =
  | "grid"
  | "ball"
  | "arrow"
  | "stop"
  | "check"
  | "plus"
  | "download"
  | "refresh"
  | "link"
  | "image"
  | "copy"
  | "code";
const paths: Record<IconName, ReactNode> = {
  grid: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>
  ),
  ball: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3v18M5.5 5.5c7 1 12 6 13 13M18.5 5.5c-7 1-12 6-13 13" />
    </>
  ),
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  check: <path d="m5 12 4 4L19 6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  download: (
    <>
      <path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 7v5h-5M4 17v-5h5M19 11a7 7 0 0 0-12-6M5 13a7 7 0 0 0 12 6" />
    </>
  ),
  link: (
    <>
      <path d="M14 3h7v7M21 3l-9 9M10 5H4v15h15v-6" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <circle cx="8" cy="8" r="1.5" />
      <path d="m3 17 5-5 4 4 3-3 6 6" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="13" rx="2" />
      <path d="M15 8V3H3v13h5" />
    </>
  ),
  code: (
    <>
      <path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18" />
    </>
  ),
};
function Icon({ name }: { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
function Button({
  children,
  icon,
  kind = "secondary",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: IconName;
  kind?: "primary" | "secondary" | "quiet" | "danger";
}) {
  return (
    <button type="button" className={`button ${kind}`} {...props}>
      {icon && <Icon name={icon} />}
      <span>{children}</span>
    </button>
  );
}
function Badge({
  children,
  good = false,
}: {
  children: ReactNode;
  good?: boolean;
}) {
  return (
    <span className={`badge ${good ? "good" : ""}`}>
      <i />
      {children}
    </span>
  );
}
function Panel({
  title,
  eyebrow,
  action,
  children,
  className = "",
}: {
  title: string;
  eyebrow?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <div>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h2>{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
function Workspace({ model: m }: { model: ReturnType<typeof useWorkspace> }) {
  const status = m.run?.status ?? "ready";
  const running = status === "running";
  return (
    <div className="workspace page-content">
      <header className="page-heading">
        <div>
          <p className="eyebrow">FOCUS, WITHOUT THE FRICTION</p>
          <h1>
            Workspace<span>.</span>
          </h1>
          <p className="subtitle">
            Pick up where you left off. Make room for what’s next.
          </p>
        </div>
        <Badge good={m.connected}>
          {m.connected ? "Mac connected" : "Reconnecting"}
        </Badge>
      </header>
      <div className="workspace-layout">
        <div className="workspace-main">
          <Panel
            title="Prepare your coding session"
            eyebrow="01 / GET INTO FLOW"
            action={
              <span className="panel-symbol">
                <Icon name="code" />
              </span>
            }
          >
            <p className="muted intro-text">
              Your project, checkpoint, and latest handoff. One clear starting
              point.
            </p>
            <label htmlFor="session-goal">
              What are you working on?{" "}
              <span className="optional">Optional</span>
            </label>
            <input
              id="session-goal"
              maxLength={300}
              value={m.goal}
              onChange={(e) => m.setGoal(e.target.value)}
              placeholder="e.g. Refine memory retrieval and run the tests"
            />
            <div className="session-actions">
              <Button
                kind="primary"
                icon="arrow"
                disabled={m.busy || running || !m.connected}
                onClick={() => void m.prepare()}
              >
                {running ? "Preparing session…" : "Prepare coding session"}
              </Button>
              {running && (
                <Button
                  kind="danger"
                  icon="stop"
                  disabled={m.busy}
                  onClick={() => void m.cancel()}
                >
                  Cancel run
                </Button>
              )}
            </div>
            <div className="run-strip">
              <span className={`status-dot ${running ? "pulsing" : ""}`} />
              <span>
                {running
                  ? "SESSION IN PROGRESS"
                  : status === "ready"
                    ? "READY WHEN YOU ARE"
                    : `SESSION ${status.toUpperCase()}`}
              </span>
              <span className="mono">LOCAL WORKFLOW</span>
            </div>
            {m.message && (
              <p className="feedback" role="status">
                {m.message}
              </p>
            )}
            {!!m.run?.result?.steps.length && (
              <ol className="steps">
                {m.run.result.steps.map((s) => (
                  <li key={s.step}>
                    <span className={`step-icon ${s.status}`}>
                      <Icon
                        name={s.status === "completed" ? "check" : "stop"}
                      />
                    </span>
                    <div>
                      <strong>{s.step.replaceAll("_", " ")}</strong>
                      <p>{s.message}</p>
                    </div>
                    <span className="step-status">{s.status}</span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
          <Panel
            title="Project briefing"
            eyebrow="02 / THE CONTEXT"
            action={<span className="small-label">CHECKPOINT</span>}
          >
            {m.run?.result?.briefing ? (
              <pre className="briefing">{m.run.result.briefing}</pre>
            ) : (
              <div className="empty briefing-empty">
                <span className="empty-icon">
                  <Icon name="grid" />
                </span>
                <h3>Your next step starts here.</h3>
                <p>
                  Prepare a session to bring your current checkpoint,
                  <br className="desktop-break" /> recent progress, and next
                  steps into view.
                </p>
              </div>
            )}
          </Panel>
        </div>
        <Panel
          title="Leave a handoff"
          eyebrow="FOR YOUR FUTURE SELF"
          className="handoff"
          action={
            <Badge good={!m.dirty && m.noteLoaded}>
              {m.dirty ? "Unsaved edits" : "Saved note"}
            </Badge>
          }
        >
          <p className="muted intro-text">
            A little context now. A smoother start next time.
          </p>
          <label htmlFor="handoff-note">Session notes</label>
          <textarea
            id="handoff-note"
            rows={12}
            maxLength={2000}
            disabled={!m.noteLoaded || m.saving}
            value={m.note}
            onChange={(e) => m.setNote(e.target.value)}
            placeholder="What changed? What’s next? Any blockers?"
          />
          <div className="field-footer">
            <span>{m.dirty ? "Not saved yet" : "Up to date"}</span>
            <span>{m.note.length} / 2,000</span>
          </div>
          <p className="feedback" role="status">
            {m.noteMessage}
          </p>
          {m.conflict && (
            <div className="conflict">
              <h3>Newer handoff found</h3>
              <p>
                Your unsaved note is safe. Compare it with the latest saved
                version.
              </p>
              <pre>{m.conflict.note?.content ?? "No saved note."}</pre>
              <div className="button-row">
                <Button onClick={m.useLatest}>Use saved version</Button>
                <Button onClick={m.keepEdits}>Keep my edits</Button>
              </div>
            </div>
          )}
          <Button
            kind="primary"
            icon="check"
            disabled={
              m.saving ||
              !m.noteLoaded ||
              !m.note.trim() ||
              !m.dirty ||
              !!m.conflict
            }
            onClick={() => void m.saveNote()}
          >
            {m.saving ? "Saving…" : "Save handoff"}
          </Button>
          {!m.noteLoaded && (
            <Button icon="refresh" onClick={() => void m.loadNote()}>
              Retry loading note
            </Button>
          )}
          <div className="handoff-bottom">
            <Icon name="grid" />
            <p>
              Saved on your Mac.
              <br />
              Available from Workspace on your iPhone.
            </p>
          </div>
        </Panel>
      </div>
      <footer className="page-footer">
        <span>JARVIS / WORKSPACE</span>
        <span>A clear context. A better session.</span>
      </footer>
    </div>
  );
}

function Studio({ model: m }: { model: ReturnType<typeof useStudio> }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [tab, setTab] = useState<"upload" | "instagram">("upload");
  const d = m.draft;
  const boston =
    d && (d.game.homeTeam.id === "2" ? d.game.homeTeam : d.game.awayTeam);
  const opponent =
    d && (d.game.homeTeam.id === "2" ? d.game.awayTeam : d.game.homeTeam);
  const caption = m.caption.text;
  useEffect(() => {
    setCopied(false);
    setCopyError("");
  }, [caption]);
  async function copyCaption() {
    try {
      await navigator.clipboard.writeText(caption);
      setCopied(true);
      setCopyError("");
    } catch {
      setCopyError("Copy unavailable. Select and copy the caption below.");
    }
  }
  const preview = m.photo?.url ?? m.savedURL;
  return (
    <div className="studio page-content">
      <header className="page-heading">
        <div>
          <p className="eyebrow">CELTICS HUSTLE / CREATIVE DESK</p>
          <h1>
            Celtics Studio<span>.</span>
          </h1>
          <p className="subtitle">
            From the final buzzer to a post that’s yours.
          </p>
        </div>
        <Badge good>Manual publishing</Badge>
      </header>
      <section className="watcher-bar" aria-label="Final-score watcher">
        <div
          className={`watcher-orbit ${m.watcher?.enabled ? "watching" : ""}`}
        >
          <Icon name="ball" />
        </div>
        <div className="watcher-description">
          <strong>
            Final-score watcher{" "}
            <Badge good={m.watcher?.enabled ?? false}>
              {m.watcher?.enabled
                ? m.watcher.checking
                  ? "Checking"
                  : "Watching"
                : "Off"}
            </Badge>
          </strong>
          <p>
            {m.watcherError || m.watcher?.message || "Connecting to watcher…"}
          </p>
          <small>
            {m.watcher?.lastCheckedAt
              ? `Last check ${new Date(m.watcher.lastCheckedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · checks every 60s after completion`
              : "Opt in · Mac awake · JARVIS running"}
          </small>
        </div>
        <Button
          icon={m.watcher?.enabled ? "stop" : "plus"}
          disabled={m.watcherBusy || !m.watcher}
          onClick={() =>
            void m.watcherAction(m.watcher?.enabled ? "stop" : "start")
          }
        >
          {m.watcher?.enabled ? "Stop watcher" : "Enable watcher"}
        </Button>
      </section>
      <div className="studio-layout">
        <div className="studio-controls">
          <Panel
            title="Select a game"
            eyebrow="01 / THE FINAL SCORE"
            action={
              <span className="small-label">{m.drafts.length} SAVED</span>
            }
          >
            <label htmlFor="game-select">Verified game</label>
            <select
              id="game-select"
              value={m.selected}
              disabled={m.busy || !m.drafts.length}
              onChange={(e) => m.chooseGame(e.target.value)}
            >
              <option value="" disabled>
                Choose a saved game
              </option>
              {m.drafts.map((game) => (
                <option key={game.id} value={game.id}>
                  {gameLabel(game)}
                </option>
              ))}
            </select>
            {d && (
              <div className="match-summary">
                <span>
                  <b>BOS</b>
                  <strong>{boston?.score}</strong>
                </span>
                <small>
                  FINAL
                  <br />
                  {gameDate(d.game.startsAt)}
                </small>
                <span>
                  <b>{opponent?.abbreviation}</b>
                  <strong>{opponent?.score}</strong>
                </span>
              </div>
            )}
            <div className="inline-actions">
              <Button
                kind="quiet"
                icon="refresh"
                disabled={m.drafting}
                onClick={() => void m.verifyLatest()}
              >
                {m.drafting ? "Verifying latest final…" : "Verify latest final"}
              </Button>
              {m.drafting && (
                <Button kind="quiet" onClick={() => void m.cancelDraft()}>
                  Cancel
                </Button>
              )}
              {d && (
                <a
                  className="text-link"
                  href={d.game.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Source <Icon name="link" />
                </a>
              )}
            </div>
            {m.draftsError && (
              <Button icon="refresh" onClick={() => void m.syncDrafts()}>
                Retry loading games
              </Button>
            )}
            <p className="microcopy">
              The newest game is selected automatically. Your photo work and
              deliberately selected older games stay put.
            </p>
          </Panel>
          <Panel
            title="Add your photo"
            eyebrow="02 / SET THE SCENE"
            action={m.photo && <Badge good>Photo staged</Badge>}
          >
            <div className="segmented" role="group" aria-label="Photo source">
              <button
                type="button"
                aria-pressed={tab === "upload"}
                onClick={() => setTab("upload")}
              >
                Upload photo
              </button>
              <button
                type="button"
                aria-pressed={tab === "instagram"}
                onClick={() => setTab("instagram")}
              >
                From @celtics
              </button>
            </div>
            {tab === "upload" ? (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  id="photo-upload"
                  className="file-input"
                  accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                  disabled={m.busy || !d || m.review === undefined}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void m.stage(file);
                    e.target.value = "";
                  }}
                />
                <button
                  className="upload-zone"
                  type="button"
                  disabled={m.busy || !d || m.review === undefined}
                  onClick={() => fileRef.current?.click()}
                >
                  <span className="upload-icon">
                    <Icon name="plus" />
                  </span>
                  <strong>{m.photo?.name ?? "Choose a game photo"}</strong>
                  <span>PNG or JPEG · up to 10 MB</span>
                </button>
              </>
            ) : (
              <div className="instagram">
                <p className="microcopy">
                  Browse recent stills from the official account. Confirm the
                  game in the original post.
                </p>
                <Button
                  icon="image"
                  disabled={m.busy || m.caption.saving || !d}
                  onClick={() => void m.findPhotos()}
                >
                  Find photos
                </Button>
                {m.loaded.length > 0 && (
                  <Button
                    kind="quiet"
                    disabled={m.busy}
                    onClick={m.clearCandidates}
                  >
                    Clear candidate previews
                  </Button>
                )}
                <div className="candidate-grid">
                  {m.suggestions.map((s) => {
                    const loaded = m.loaded.find(
                      (p) => p.suggestion.id === s.id,
                    );
                    return (
                      <article className="candidate" key={s.id}>
                        {loaded ? (
                          <>
                            <img
                              src={loaded.url}
                              alt="Candidate from @celtics; confirm game identity"
                            />
                            <Button
                              kind={
                                m.photo?.url === loaded.url
                                  ? "primary"
                                  : "secondary"
                              }
                              disabled={m.busy}
                              onClick={() => m.choosePhoto(loaded)}
                            >
                              {m.photo?.url === loaded.url
                                ? "Selected"
                                : "Use this photo"}
                            </Button>
                          </>
                        ) : (
                          <Button
                            icon="image"
                            disabled={m.busy}
                            onClick={() => void m.loadPhoto(s)}
                          >
                            Load preview
                          </Button>
                        )}
                        <p>{s.caption || "Photo from @celtics"}</p>
                        <a
                          className="text-link"
                          href={s.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Original post <Icon name="link" />
                        </a>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}
            {m.photo && (
              <div className="selected-photo">
                <Icon name="check" />
                <span>{m.photo.name}</span>
                <button
                  className="plain"
                  disabled={m.busy}
                  onClick={m.clearPhoto}
                >
                  Clear
                </button>
              </div>
            )}
            <p className="microcopy">
              Center crop. Original scorecard. No filters.
            </p>
            {m.photoMessage && (
              <p className="feedback" role="status">
                {m.photoMessage}
              </p>
            )}
            <Button
              kind="primary"
              icon="arrow"
              disabled={m.busy || !m.photo || !d || m.review === undefined}
              onClick={() => void m.mutate("prepare")}
            >
              {m.busy ? "Working…" : "Prepare post"}
            </Button>
            <details className="import-details">
              <summary>Already finished it in Canva?</summary>
              <p className="microcopy">
                Import your finished 1080 × 1350 PNG into the same review flow.
              </p>
              <input
                className="file-input"
                ref={importRef}
                type="file"
                aria-label="Finished Canva PNG"
                accept="image/png,.png"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void m.mutate("import", f);
                  e.target.value = "";
                }}
              />
              <Button
                disabled={m.busy || !d || m.review === undefined}
                onClick={() => {
                  if (
                    !m.photo ||
                    window.confirm(
                      "Import a finished PNG instead? Your staged background will be cleared only after a confirmed save.",
                    )
                  )
                    importRef.current?.click();
                }}
              >
                Import finished PNG
              </Button>
              <a href="/legacy" className="text-link">
                Canva connection & templates <Icon name="link" />
              </a>
            </details>
          </Panel>
          <Panel
            title="Caption"
            eyebrow="THE WORDS TO GO WITH IT"
            action={
              <Button
                kind="quiet"
                icon="copy"
                disabled={!caption}
                onClick={() => void copyCaption()}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            }
          >
            <CaptionEditor model={m.caption} />
            {copyError && (
              <p role="status" className="feedback">
                {copyError}
              </p>
            )}
            <p className="microcopy">
              Generated from verified facts. Review your edits before posting. Source link stays out of the copied caption.
            </p>
          </Panel>
        </div>
        <div className="preview-column">
          <Panel
            title="Post preview"
            eyebrow="03 / MAKE IT POST-WORTHY"
            action={
              <Badge good={!!m.review && !m.photo}>
                {m.photo
                  ? "Background staged"
                  : m.review
                    ? m.review.status.replaceAll("_", " ")
                    : "No post yet"}
              </Badge>
            }
            className="preview-panel"
          >
            <div
              className={`post-canvas ${preview ? "has-image" : ""}`}
              data-testid="post-canvas"
            >
              {preview ? (
                <img
                  src={preview}
                  alt={
                    m.photo
                      ? "Staged game photo, before scorecard preparation"
                      : "Saved finished Celtics Hustle scorecard"
                  }
                />
              ) : (
                <div className="empty">
                  <div className="empty-court">
                    <Icon name="ball" />
                  </div>
                  <p className="eyebrow">YOUR NEXT POST</p>
                  <h3>
                    The game ends.
                    <br />
                    Your story begins.
                  </h3>
                  <p>
                    Select a verified game and add a photo.
                    <br />
                    JARVIS will bring your scorecard to life.
                  </p>
                </div>
              )}
            </div>
            <div className="preview-meta">
              <span>1080 × 1350</span>
              <span>
                {m.photo
                  ? "PHOTO ONLY · PREPARE TO ADD SCORECARD"
                  : m.savedURL
                    ? "SAVED PNG · ORIGINAL ARTWORK"
                    : "4:5 PORTRAIT"}
              </span>
            </div>
            <p className="feedback" role="status">
              {m.message}
            </p>
            <div className="review-actions">
              <Button
                kind="primary"
                icon="check"
                disabled={
                  m.busy ||
                  m.caption.saving ||
                  m.caption.dirty ||
                  !m.review ||
                  !m.savedURL ||
                  !!m.photo
                }
                onClick={() => void m.mutate("approved")}
              >
                Approve post
              </Button>
              <Button
                disabled={
                  m.busy ||
                  m.caption.saving ||
                  m.caption.dirty ||
                  !m.review ||
                  !!m.photo
                }
                onClick={() => void m.mutate("needs_review")}
              >
                Needs review
              </Button>
              <Button
                kind="quiet"
                icon="refresh"
                disabled={m.busy || m.caption.saving || !d}
                onClick={() => void m.refreshReview()}
              >
                Refresh review
              </Button>
            </div>
            <PublishingPanel
              base="/api/celtics"
              id={m.selected}
              review={m.review}
              blocked={
                m.busy ||
                m.caption.saving ||
                m.caption.dirty ||
                !!m.photo ||
                !m.savedURL
              }
            />
            <div className="export-row">
              <div>
                <strong>Ready for your feed.</strong>
                <p>
                  {m.review?.status === "approved"
                    ? "Approved. Export and publish when you’re ready."
                    : "Inspect the crop, score, date, and caption first."}
                </p>
              </div>
              {m.savedURL && !m.photo ? (
                <a
                  className="button secondary"
                  href={m.savedURL}
                  download={`celtics-hustle-${d?.id ?? "post"}.png`}
                >
                  <Icon name="download" />
                  Download PNG
                </a>
              ) : (
                <Button icon="download" disabled>
                  Download PNG
                </Button>
              )}
            </div>
            <p className="microcopy">
              Downloading does not publish. Approval is your review decision,
              not an Instagram action.
            </p>
          </Panel>
        </div>
      </div>
      <footer className="page-footer">
        <span>CELTICS HUSTLE / STUDIO</span>
        <span>Made by JARVIS. Reviewed by you.</span>
      </footer>
    </div>
  );
}

function App() {
  const [route, setRoute] = useState(
    location.hash.startsWith("#/studio") ? "studio" : "workspace",
  );
  const workspace = useWorkspace();
  const studio = useStudio();
  const gameday = useGameday();
  const [studioMode, setStudioMode] = useState("final");
  useEffect(() => {
    const change = () =>
      setRoute(location.hash.startsWith("#/studio") ? "studio" : "workspace");
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  useEffect(() => {
    document.title = `${route === "studio" ? "Celtics Studio" : "Workspace"} · JARVIS`;
  }, [route]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (workspace.dirty || studio.photo || gameday.photo) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [workspace.dirty, studio.photo, gameday.photo]);
  return (
    <div className={`app theme-${route}`}>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="sidebar">
        <a className="wordmark" href="#/workspace" aria-label="JARVIS home">
          <span>J</span>
          <b>JARVIS</b>
        </a>
        <nav aria-label="Main navigation">
          <a
            href="#/workspace"
            aria-label="Workspace"
            className={route === "workspace" ? "active" : ""}
            aria-current={route === "workspace" ? "page" : undefined}
          >
            <Icon name="grid" />
            <span>Workspace</span>
            {workspace.dirty && (
              <i className="nav-unsaved" title="Unsaved handoff" />
            )}
          </a>
          <a
            href="#/studio"
            aria-label="Studio"
            className={route === "studio" ? "active" : ""}
            aria-current={route === "studio" ? "page" : undefined}
          >
            <Icon name="ball" />
            <span>Studio</span>
            {(studio.photo || gameday.photo) && (
              <i className="nav-unsaved" title="Staged photo" />
            )}
          </a>
        </nav>
        <div className="sidebar-foot">
          <span className="avatar">M</span>
          <span>
            PERSONAL
            <br />
            SYSTEM
          </span>
        </div>
      </aside>
      <main id="main-content">
        <div className="topbar">
          <span>
            {location.port === "4321" && (
              <b className="preview-label">PREVIEW</b>
            )}
            JARVIS <i>/</i>{" "}
            {route === "studio" ? "CELTICS STUDIO" : "WORKSPACE"}
          </span>
          <span>
            <i className="status-dot" /> YOUR MAC. YOUR ASSISTANT.
          </span>
        </div>
        <div hidden={route !== "workspace"}>
          <Workspace model={workspace} />
        </div>
        <div hidden={route !== "studio"}>
          <div
            className="segmented studio-mode"
            role="group"
            aria-label="Post type"
          >
            <button
              aria-pressed={studioMode === "final"}
              onClick={() => setStudioMode("final")}
            >
              Final Score
            </button>
            <button
              aria-pressed={studioMode === "gameday"}
              onClick={() => setStudioMode("gameday")}
            >
              Gameday
            </button>
          </div>
          <div hidden={studioMode !== "final"}>
            <Studio model={studio} />
          </div>
          <div hidden={studioMode !== "gameday"}>
            <Gameday model={gameday} />
          </div>
        </div>
      </main>
    </div>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
