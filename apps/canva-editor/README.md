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

Keep the development server on localhost:8080 running while opening/using JARVIS
Celtics in Canva. The Developer Portal's Development URL remains localhost:8080.
An absent local-config preview-link warning is expected; preview from the portal.
No credentials or environment files are included or needed by this app's source.
A future uploaded bundle could remove the local server requirement; uploading is
not part of this milestone's delivered setup.

## Normal use

1. Select a saved verified game on JARVIS's local page.
2. Connect Canva for new copies, then choose **Create or reuse Canva copy**.
3. Download its game-data JSON and open the tracked copy link.
4. Open JARVIS Celtics inside the copy; import the JSON and review facts/source.
5. Click **Inspect Canva copy**, then **Fill selected game in Canva copy**.
6. Inspect the design and PNG, add your own game photo, and export manually.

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
