# JARVIS Celtics Canva editor

This separate browser app fills existing scorecard copies inside Canva. It uses
the official Canva Apps SDK; keep LICENSE.md with the derived starter components.
The root JARVIS process creates/tracks copies and exports game data, while this
app imports that data and updates existing text ranges. It does not publish posts.

## Start during development

Requires Node 22, 24, or 26. Keep this terminal separate from JARVIS (port 3210):

```sh
cd apps/canva-editor
PATH="/opt/homebrew/opt/node@22/bin:$PATH" npm ci --ignore-scripts
PATH="/opt/homebrew/opt/node@22/bin:$PATH" npm start
```

The local server is now optional, for editing/testing source through the
Development URL. Normal use runs the uploaded Canva bundle and needs no port-8080
server. The Developer Portal retains localhost:8080 for optional development;
choose **JavaScript bundle** in Preview options when using the hosted version.
No credentials or environment files are included in this app's source.

## Build and upload a standalone bundle

```sh
PATH="/opt/homebrew/opt/node@22/bin:$PATH" npm run build
```

The explicit frontend-only Webpack build writes `dist/app.js`, embeds styles and
assets, forbids split chunks/source maps, and checks Canva's 5 MB single-file
limit before replacing the previous bundle. It does not run Canva's CLI config
loader, dotenv, a backend, or any environment-file loader. A failed build leaves
the previous output in place. Build artifacts remain ignored by Git.

In Developer Portal, open JARVIS Celtics → Inside Canva → Code upload and upload
`dist/app.js` under JavaScript bundle. Under Preview options choose **JavaScript
bundle**, then Preview. The existing Development URL may remain for optional
future development; selecting the uploaded bundle is what controls this preview.
No public submission or app-store release is required for the current preview test.

Milestone 38 acceptance passed: the bundle (1,133,495 bytes) was uploaded and
saved, and Canva explicitly confirmed it was running from the app source bundle,
not localhost. The user then stopped port 8080 and passed app reopening, JSON
import, inspection/fill, PNG field/outline checks, and repeat opening in a copy.
The app remains a draft; no public release was submitted. Clearing Development URL
failed to save, so it remains available for optional development without affecting
the tested bundle-based flow.

After changing editor code, rebuild and upload the new app.js: changes on disk do
not update the hosted version automatically. Keep the prior bundle/source version
if rollback is needed. JARVIS's separate port-3210 service remains necessary for
verification, copy creation, and downloading game data, not for filling downloaded
JSON through the hosted editor.

## Normal use

1. Select a saved verified game on JARVIS's local page.
2. Connect Canva for new copies, then choose **Create or reuse Canva copy**.
3. Download its game-data JSON and open the tracked copy link.
4. Open JARVIS Celtics inside the copy; import the JSON and review facts/source.
5. Click **Inspect Canva copy**, then **Fill selected game in Canva copy**.
6. Choose a local JPG/PNG up to 7 MB, review its preview, then click **Apply photo as background**. This uploads the image and replaces the current page background without filters. Check Canva's crop and adjust if needed, then export the PNG manually.
7. **Export finished post as PNG** checks one matching filled scorecard and a photo background, then opens Canva's PNG-only dialog. Keep 1× / 1080 × 1350. The returned preview must load at that size before **Open exported PNG to save** becomes available. The browser may download the image or open it for manual saving. Cancelling is supported; a saved file or approval is never inferred from opening its link.

The exported preview is a snapshot. Export again after any subsequent Canva edits.
Temporary export links stay only in editor memory and are not logged or journaled.
No export file is sent to JARVIS's server and no Instagram publication occurs.

Milestone 40 live acceptance passed PNG export/preview/save at 1080 × 1350,
correct fields, crop and score outlines, plus cancellation followed by a successful
export retry. Twenty editor tests, TypeScript, and bundle build passed. The
supported flow still includes Canva's export dialog and explicit browser saving.

Background application accepts either the original placeholders or fields matching
the imported game. It checks the current page before uploading and again before
applying, rejecting a page switch. Foreground elements are not edited by this
action. Clearing the local selection does not remove an already applied background.
Milestone 39 live checks passed placement/export with preserved outlines, replacement,
and offline failure followed by successful retry after reconnecting. Automatic photo
discovery, Vignette/Aero filters, automatic export, and approval feedback to JARVIS
are not implemented.

Filenames include Eastern game date, teams, and ESPN ID, for example
`2026-12-14-celtics-vs-wizards-espn-401910107-canva.json`. Legacy filenames and
browser repeat-download suffixes are accepted. Files over 16 KB, wrong template
versions, unexpected fields, or inconsistent game identities are rejected before
filling. A JSON file is an unsigned snapshot, not a live lookup or authenticated
attestation: import only unchanged downloads from your own JARVIS.

## Template contract

The approved source is DAHd6Ub6LWo, one 1080 × 1350 page. Both scores start at
444: exactly two unlocked, unrotated, ungrouped text boxes wholly on the left for
Boston and two wholly on the right for its opponent. Score tops must be within
950–1200 px. The editable opponent label is OPPONENT, the date is SEP 27, 2020,
and FINAL occurs once and may remain locked. The app chooses teams by position,
not element order; malformed or ambiguous layouts stop before mutation.

All replacements are planned before changing existing text ranges through
openDesign. No new layers, fonts, colors, or effects are explicitly applied.
The user passed PNG acceptance for imported game fields, complete outlines,
win/loss ordering, long TRAIL BLAZERS text, and Mac/iPhone appearance.

Never fill the master. Canva may autosave after the explicit Fill action.
JARVIS's copy_ready status means a tracked copy exists; it does not mean the editor
fill or visual review is complete. No completion callback is implemented.
Repeated copy requests reuse the per-game record even after restart; old links
keep their original artwork rather than being silently upgraded after source changes.
An uncertain copy result requires manual inspection rather than an automatic retry.

## Checks

```sh
npm run lint:types
npm test -- --runInBand
```

The obsolete MCP text-editing path, three-layer IDs, preview approval controls,
and hard-coded proof-game snapshot were removed. Saved-copy records retain their
legacy read compatibility. Historical one-off acceptance files were removed after
their tests passed; saved drafts and backup journals were preserved.
