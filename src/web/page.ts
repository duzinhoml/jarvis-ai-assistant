export const renderLegacyWorkflowPage = (): string => {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <title>JARVIS Coding Session</title>
    <style>
      :root { color-scheme: dark; font-family: system-ui, sans-serif; }
      * { box-sizing: border-box; }
      body { margin: 0; background: #101820; color: #eef4f8; line-height: 1.6; }
      main { max-width: 800px; margin: 0 auto; padding: 48px 24px; }
      h1 { line-height: 1.2; margin-bottom: 12px; }
      h2 { font-size: 1.15rem; margin-top: 0; }
      .intro, .note { color: #becdd7; }
      label[for="session-goal"], label[for="handoff-content"] { display: block; margin: 24px 0 8px; font-weight: 600; }
      textarea { display: block; width: 100%; font: inherit; resize: vertical;
        padding: 12px; border: 1px solid #8095a4; border-radius: 8px;
        background: #182630; color: #eef4f8; }
      textarea::placeholder { color: #becdd7; opacity: 1; }
      textarea:focus-visible { outline: 3px solid #fff; outline-offset: 4px; }
      .controls { display: flex; flex-wrap: wrap; gap: 12px; margin: 28px 0 16px; }
      button { font: inherit; font-weight: 600; padding: 12px 18px; border: 1px solid #8095a4;
        border-radius: 8px; background: #203443; color: #eef4f8; cursor: pointer; }
      #start-workflow { background: #97dcf0; color: #10212a; border-color: #97dcf0; }
      button:disabled { opacity: .5; cursor: not-allowed; }
      button:focus-visible { outline: 3px solid #fff; outline-offset: 4px; }
      #workflow-status { min-height: 3.2em; }
      section { background: #182630; border: 1px solid #354b5a; border-radius: 10px;
        padding: 24px; margin-top: 20px; }
      ol { padding-left: 24px; }
      li + li { margin-top: 12px; }
      pre { font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: 0; }
      li { overflow-wrap: anywhere; }
      .note { font-size: .9rem; }
      #start-celtics { background: #a4e4bd; color: #102a1b; border-color: #a4e4bd; }
      #celtics-status { min-height: 3.2em; }
      #post-review-draft, #post-review-file, #post-review-photo { display: block; width: 100%; max-width: 100%; margin: 8px 0 16px; font: inherit; }
      #post-review-image { display: block; max-width: 100%; height: auto; border-radius: 8px; }
      #post-review-approve { background: #a4e4bd; color: #102a1b; border-color: #a4e4bd; }
      a { color: #97dcf0; overflow-wrap: anywhere; }
      a:focus-visible { outline: 3px solid #fff; outline-offset: 4px; }
      @media (max-width: 480px) {
        main { padding: 24px 16px; }
        section { padding: 16px; }
        button { width: 100%; }
      }
    </style>
    <script src="/client.js" defer></script>
    <script src="/canva-client.js" defer></script>
    <script src="/review-client.js" defer></script>
    <script src="/watcher-client.js" defer></script>
  </head>
  <body>
    <main>
      <h1>JARVIS Coding Session</h1>
      <p class="intro">Open your JARVIS workspace in Visual Studio Code and read your checkpoint briefing.</p>
      <p class="note">Local access on this Mac. Opening this page does not start a workflow.</p>
      <label for="session-goal">Session goal (optional)</label>
      <textarea id="session-goal" maxlength="300" rows="3" placeholder="For example: Improve memory retrieval." aria-describedby="session-goal-help"></textarea>
      <p id="session-goal-help" class="note">Add a goal to your briefing, up to 300 characters. This does not change your checkpoint or run additional actions.</p>
      <div class="controls">
      <button id="start-workflow" type="button" disabled>
        Prepare coding session
      </button>
      <button id="cancel-workflow" type="button" disabled>
        Cancel
      </button>
      </div>
      <p id="workflow-status" role="status" aria-live="polite" aria-atomic="true">Connecting to the workflow server…</p>
      <noscript><p>Enable JavaScript to prepare a coding session and view workflow status.</p></noscript>
      <section aria-labelledby="handoff-heading">
        <h2 id="handoff-heading">Coding-session handoff</h2>
        <label for="handoff-content">Handoff note</label>
        <textarea id="handoff-content" maxlength="2000" rows="6" disabled aria-describedby="handoff-help" placeholder="Completed: Added session goals.&#10;Stopped at: Planning persistent notes.&#10;Next: Connect the handoff editor."></textarea>
        <p id="handoff-help" class="note">Save where you stopped and what to do next, up to 2000 characters. Saving replaces the shared note on your Mac. Unsaved edits are lost when you refresh.</p>
        <button id="save-handoff" type="button" disabled>Save handoff note</button>
        <p id="handoff-status" role="status" aria-live="polite" aria-atomic="true">Loading saved handoff…</p>
        <p id="handoff-updated" class="note"></p>
        <div id="handoff-conflict" hidden>
          <h3>Latest saved handoff</h3>
          <pre id="handoff-latest-content"></pre>
          <p class="note">Your draft is still in the editor. Copy anything you want to keep before choosing Use latest saved note; that replaces your draft without saving.</p>
          <button id="use-latest-handoff" type="button">Use latest saved note</button>
        </div>
      </section>
      <section aria-labelledby="steps-heading">
        <h2 id="steps-heading">Step outcomes</h2>
        <p class="note">Step outcomes appear after the workflow stops. Cancelling cannot undo actions already completed.</p>
        <ol id="workflow-steps"></ol>
      </section>

      <section aria-labelledby="briefing-heading">
        <h2 id="briefing-heading">Checkpoint briefing</h2>
        <pre id="workflow-briefing"></pre>
      </section>
      <p class="note">This page shows the latest run. The service retains up to 20 runs in memory. Restarting the server clears them.</p>
      <section aria-labelledby="celtics-heading">
        <h2 id="celtics-heading">Celtics final-score draft</h2>
        <p>Verify the most recent completed Celtics game within the past 30 days and prepare its factual caption. Use your Canva artwork below for the scorecard.</p>
        <p class="note">Draft only. Nothing is published to Instagram. Saved drafts remain available after a restart.</p>
        <div class="controls">
          <button id="start-celtics" type="button" disabled>Draft Celtics final-score post</button>
          <button id="cancel-celtics" type="button" disabled>Cancel Celtics request</button>
        </div>
        <p id="celtics-status" role="status" aria-live="polite" aria-atomic="true">Celtics draft controls are not connected yet.</p>
        <div id="celtics-result" hidden>
          <h3 id="celtics-result-heading">Final-score draft</h3>
          <p id="celtics-game-summary"></p>
          <h3>Caption</h3>
          <pre id="celtics-caption"></pre>
          <p><a id="celtics-source" target="_blank" rel="noopener noreferrer">View game on ESPN</a></p>
          <p id="celtics-verified" class="note"></p>
        </div>
        <h3>Saved drafts</h3>
        <p id="celtics-saved-status" class="note">Saved drafts are not loaded yet.</p>
        <ul id="celtics-saved-drafts"></ul>
      </section>
      <section aria-labelledby="celtics-watcher-heading">
        <h2 id="celtics-watcher-heading">Celtics final-score watcher</h2>
        <p>Opt in to check for a verified final immediately, then 60 seconds after each completed check. Keep your Mac awake and JARVIS running. The watcher starts off after every restart; closing this page does not stop it.</p>
        <p class="note">The first check may find an earlier final. Photo selection, post preparation and approval stay manual. Nothing is published.</p>
        <div class="controls">
          <button id="celtics-watcher-start" type="button" disabled>Enable watcher</button>
          <button id="celtics-watcher-stop" type="button" disabled>Stop watcher</button>
          <button id="celtics-watcher-refresh" type="button" disabled>Refresh watcher status</button>
        </div>
        <p id="celtics-watcher-status" role="status" aria-live="polite">Loading watcher status…</p>
        <p id="celtics-watcher-checked" class="note"></p>
        <p id="celtics-watcher-ready" class="note"></p>
      </section>
      <section aria-labelledby="canva-heading">
        <h2 id="canva-heading">Celtics Hustle — Canva copy</h2>
        <p>Use your original Canva artwork with a saved verified game. The master stays untouched. Opponent nameplates stay green; add your own photo in Canva.</p>
        <p class="note">Connect and manage Canva on this Mac at http://127.0.0.1:3210. Reconnect after restarting JARVIS. On Canva Free, add the photo in Canva and export the finished post; transparent-background export is not included.</p>
        <div class="controls">
          <button id="canva-connect" type="button" disabled>Connect Canva on this Mac</button>
          <button id="canva-disconnect" type="button" disabled>Disconnect Canva</button>
          <button id="canva-refresh" type="button">Refresh Canva status</button>
        </div>
        <p id="canva-status" role="status" aria-live="polite" aria-atomic="true">Loading Canva status…</p>
        <label for="canva-draft">Saved verified game</label>
        <p id="canva-drafts-status" class="note" role="status">Loading saved verified games…</p>
        <select id="canva-draft" disabled aria-label="Saved verified game"></select>
        <div class="controls"><button id="canva-editor-data" type="button" disabled>Download game data for Canva editor</button></div>
        <p id="canva-editor-message" class="note" role="status"></p>
        <div class="controls"><button id="canva-prepare" type="button" disabled>Create or reuse Canva copy</button></div>
        <p class="note">Open the tracked copy below, then import the downloaded game JSON in JARVIS Celtics inside Canva. Filling saves through Canva; inspect the design and exported PNG there. JARVIS does not yet receive confirmation that the editor fill was completed.</p>
        <p class="note">The scorecard displays FINAL for every completed game, including overtime. Verified overtime information remains in the game facts and caption.</p>
        <p><a id="canva-open" target="_blank" rel="noopener noreferrer" hidden>Open the separate Canva copy</a></p>
        <p class="note">One copy reservation per game is kept across restarts. An uncertain result requires manual review instead of another automatic copy. Nothing is posted to Instagram.</p>
      </section>
      <section aria-labelledby="post-review-heading">
        <h2 id="post-review-heading">Celtics Hustle — finished post review</h2>
        <p>Choose a saved game, then prepare a post with your game photo or import a finished Canva PNG. Review the image, saved caption, and source together on your Mac or iPhone.</p>
        <p class="note">Approval records your decision; it does not publish to Instagram. Check that the image's scores, opponent, and date match the selected game before approving.</p>
        <label for="post-review-draft">Game to review</label>
        <select id="post-review-draft" disabled><option value="">Choose a saved game</option></select>
        <h3>Find a photo from @celtics</h3>
        <p class="note">Find recent photos posted during this game's time window. Timing and captions are clues, not confirmation: check the photo and original post before selecting it. You can always upload your own photo below.</p>
        <button id="post-review-find-photos" type="button" disabled>Find photos</button>
        <p id="post-review-photo-search-status" role="status" aria-live="polite">Photo suggestions are not connected yet.</p>
        <div id="post-review-photo-suggestions"></div>
        <h3>Prepare a post with your photo</h3>
        <label for="post-review-photo">Game photo (PNG or JPEG, up to 10 MB)</label>
        <input id="post-review-photo" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" disabled aria-describedby="post-review-photo-help">
        <p id="post-review-photo-help" class="note">JARVIS adds the saved game's scores, opponent, and date using the approved scorecard. The photo is center-cropped without filters. Inspect the finished crop before approving. A changed post resets its decision to Awaiting review.</p>
        <div class="controls">
          <button id="post-review-prepare" type="button" disabled>Prepare post</button>
          <button id="post-review-clear-photo" type="button" disabled>Clear selected photo</button>
        </div>
        <h3>Or import a finished Canva post</h3>
        <label for="post-review-file">Finished Canva post (PNG, up to 10 MB)</label>
        <input id="post-review-file" type="file" accept=".png,image/png" disabled aria-describedby="post-review-upload-help">
        <p id="post-review-upload-help" class="note">Importing a changed PNG or caption resets the post to Awaiting review. An identical import preserves its current decision. The saved caption comes from JARVIS's verified game draft.</p>
        <div class="controls">
          <button id="post-review-import" type="button" disabled>Import finished PNG</button>
          <button id="post-review-clear-file" type="button" disabled>Clear selected PNG</button>
          <button id="post-review-refresh" type="button" disabled>Refresh post review</button>
        </div>
        <p id="post-review-status" role="status" aria-live="polite" aria-atomic="true">Post review controls are not connected yet.</p>
        <div id="post-review-result" hidden>
          <h3 id="post-review-game"></h3>
          <p id="post-review-decision"></p>
          <p id="post-review-updated" class="note"></p>
          <img id="post-review-image" alt="Saved Celtics Hustle post for review" width="1080" height="1350" hidden>
          <p id="post-review-image-status" class="note" role="status"></p>
          <h3>Caption for this post</h3>
          <pre id="post-review-caption"></pre>
          <p><a id="post-review-source" target="_blank" rel="noopener noreferrer" hidden>View verified game source on ESPN</a></p>
          <p class="note">Approve only after checking the complete image and caption. If another device changes this review, refresh before making a new decision.</p>
          <div class="controls">
            <button id="post-review-approve" type="button" disabled>Approve post</button>
            <button id="post-review-needs-review" type="button" disabled>Needs review</button>
          </div>
        </div>
      </section>
    </main>
  </body>
</html>`;
};

export const renderWorkflowPage = (): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#101215"><title>Workspace · JARVIS</title><link rel="stylesheet" href="/ui/app.css">
<script type="module" src="/ui/app.js"></script></head><body><div id="root"></div>
<noscript>JARVIS requires JavaScript to prepare sessions and review posts. Enable JavaScript and reload.</noscript></body></html>`;
