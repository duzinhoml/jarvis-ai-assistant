export const renderWorkflowPage = (): string => {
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
    </main>
  </body>
</html>`;
};
