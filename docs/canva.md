# Celtics Hustle Canva workflow

The artwork source is the user's [two-layer master](https://www.canva.com/design/DAHd6Ub6LWo/edit), one 1080 × 1350 page. Each team has two overlapping score layers containing `444`; the other fields are `OPPONENT`, `SEP 27, 2020`, and `FINAL`. FINAL may stay locked because it is never changed. Boston stays on the left, win or lose. The green nameplate, logo, frame, and texture are preserved.

## Current flow

1. Verify and save the game using the existing Celtics workflow.
2. Select that saved game in the local Canva section and connect Canva if creating a new copy.
3. **Create or reuse Canva copy** creates an independent copy of the two-layer source, or returns the already tracked record for that game. It does not open a text transaction or edit any text through MCP.
4. **Download game data for Canva editor** exports text built from the server's stored validated game facts. The data contains no credentials, authorization state, or Canva edit links. Download again after a template-version change; old files are rejected.
5. Open the tracked copy, open **JARVIS Celtics** inside Canva, and import the JSON. Review the displayed facts and source, inspect the copy, then explicitly click Fill. Canva may autosave those edits immediately; this is not a temporary JARVIS approval transaction.
6. Choose a JPG or PNG from that game (up to 7 MB). Selection only shows a local preview. **Apply photo as background** uploads it to Canva and replaces the current page background without filters. The imported game must match the scorecard's placeholders or filled fields. Review the crop in Canva and adjust if needed, then export manually. Nothing is published to Instagram. Milestone 39 live acceptance passed placement/export, replacement, and offline failure followed by successful retry after reconnecting, with scorecard artwork/effects preserved.

The editor app is in `apps/canva-editor`, with separate dependencies and Node 22/24/26. Normal use now runs the uploaded Canva bundle; no localhost:8080 server is required. The local server is optional for source development. JARVIS's server remains at port 3210; once JSON is downloaded, the editor does not fetch from that server. See the app README for startup commands. The user verified the uploaded bundle with port 8080 stopped; rebuild/re-upload after future editor-code changes.

The SDK `openDesign` path identifies two score boxes wholly on each side by their geometry, never list order. It plans all replacements before changing existing text ranges and leaves FINAL unchanged. Grouped, locked, rotated, missing, or ambiguous editable game fields are rejected. The user passed the selected-draft fill and PNG export check, confirming correct fields, full outlines, and no leftover 444 without refreshing Effects. The tracked copy/import/fill/export flow passed the user’s live checks.

## Copy tracking and review boundaries

One per-game reservation remains in ignored `data/canva-copies.json`. New successful copies have status `copy_ready`, meaning the copy exists, not that text was filled or reviewed. JARVIS does not receive a completion callback from the editor app yet. Repeating the request, refreshing, or restarting reuses the record. Changed game facts require manual review; the service will not silently overwrite a copy.

Existing saved links remain intact even when their artwork predates the current master. They are not automatically upgraded or recreated. An uncertain copy response remains `needs_review`, including across restart, to avoid automatic duplicates. A failed read-only capability check creates no reservation. A returned copy link is retained if later journaling cannot be confirmed.

The obsolete MCP edit/commit/cancel implementation, three-layer mappings, old
preview approval UI, and save/discard endpoints have been removed. The MCP adapter
only advertises and invokes copy-design. Older saved/discarded/unfinished record
formats remain readable so their links are preserved; unfinished records require
manual inspection, never a recreated edit transaction.

Game JSON is an unsigned local snapshot. The editor validates its schema, template ID, source/game identity, permitted text, and score bounds; it cannot authenticate a manually edited file. Import only unchanged files downloaded from your own JARVIS.

## Private setup on your Mac

In the Canva Developer Portal, enable **Canva MCP** under **Outside Canva → Configuration**. Keep the registered redirect URL exactly:

```text
http://127.0.0.1:3210/canva/oauth/callback
```

You must personally generate and handle your Canva application's client secret. Do not paste credentials into chat, project source, screenshots, or logs. Privately add `CANVA_CLIENT_ID` and `CANVA_CLIENT_SECRET` to the project's Git-ignored `.env` file, then start or restart JARVIS with `npm start`.

The workflow service loads the project-root `.env` file at runtime before creating the Canva service. The path is relative to the entry module, independent of the terminal's current directory. Existing exported variables take precedence. If the file is absent, the standalone workflow service can still use exported variables or operate with Canva unconfigured. Other loading errors stop startup with a fixed diagnostic that does not echo configuration contents. Automated tests replace the loader and do not read the actual file or values.

Open the local JARVIS page on the Mac, click **Connect Canva on this Mac**, and complete the Canva sign-in/consent screen. Follow **Return to JARVIS** on the callback page. Authorization state, PKCE verification, and SDK-managed tokens remain only in process memory. Reconnect after restarting the service. **Disconnect Canva** drops the local session; revoke the app in Canva separately if you want to remove its account authorization.

The first version limits Canva connection, copy preparation, legacy preview approval, and disconnect to the Mac's loopback page. The existing coding-session and Celtics verification features retain their private phone access. The saved Canva design link can be opened on the iPhone after saving.

## Acceptance evidence

User-run checks passed fresh copies for all three saved games, reuse of the same
tracked link, selected-draft imports, correct fields, and PNG outlines without
refreshing Effects. The latest two-layer source was inspected read-only before
configuration. An isolated historical loss (Celtics 113–Heat 125, Sep 27, 2020)
passed Boston-left ordering and PNG appearance; a source-checked historical win
against Portland (128–124, Aug 2, 2020) passed TRAIL BLAZERS nameplate fit. Finished
exports also passed the user's Mac/iPhone visual check. Test files were kept outside
saved drafts/tracking and removed after acceptance.

The post-cleanup restart/open/import smoke check and a source-checked double-OT
export also passed (Celtics 129–Knicks 131, Mar 5, 2023). The scorecard kept FINAL,
while the production caption check retained FINAL (2OT). ESPN reported completed
period 6 and NBA.com independently confirmed double overtime. This separate
historical fixture was not added to saved drafts/tracking and was removed after
acceptance. The agreed milestone acceptance checks are complete.

## Limits and checks

Milestone 40 is complete for editor-assisted export: the editor offers a guarded single-page PNG export,
an exported-image preview with a 1080 × 1350 dimension check, and an explicit
external-open action for saving. Canva's export dialog still requires user input;
the app cannot force scale through this SDK. Keep 1× selected. Cancellation,
unfinished fields, absent backgrounds, and multiple outputs are handled without
design edits. Export links remain temporary in-memory references, not saved records
or approval evidence. User-run live checks passed export/preview/save at the target
size with correct fields, crop and outlines, and cancellation followed by successful
retry. All 20 editor tests, TypeScript, and bundle build passed. Automatic export
delivery to JARVIS remains future work. Milestone 41 adds manual PNG import and review below.

Canva Free does not include transparent-background export. Apply your selected photo and export the finished composition. No automatic photo retrieval, cloud watcher, scheduled checks, automatic export, or Instagram publishing is included. Vignette 50 and Natural Aero 40 are deferred by agreement; the background path applies no filters. The 7 MB input cap accommodates Canva's 10 MB base64 data-URL limit.

The SVG/PNG renderer is retired. Compatible version-2 drafts preserve validated facts/captions/timestamps while dropping obsolete SVG; normal saves write version 3. Existing saved drafts and copy records are not reset by the new flow.

Run root `npm test`, TypeScript, and the editor package's separate TypeScript/tests. Current checks cover OAuth guards, safe routes, copy-only creation, no text mutations, reuse across restart, uncertain outcomes, legacy link preservation, imported-data validation, and position-based layer selection. Real Canva export appearance remains a live acceptance check.

Official references: [Canva setup](https://www.canva.dev/docs/apps/quickstart/), [MCP access](https://www.canva.dev/docs/apps/mcp/access/), and [editor openDesign API](https://www.canva.dev/docs/apps/api/latest/design-open-design/).

## Milestone 41: review the finished post in JARVIS

After saving the exported Canva PNG, choose its saved game in **finished post
review**, select the complete PNG (not the background-only photo), and press
**Import finished PNG**. Opening the page and selecting a file do not upload or
approve anything. The caption comes from the saved verified game, not upload input.
Check the image, caption, and ESPN source together, then choose **Approve post**
or **Needs review**. Both the Mac's local page and the configured private Tailscale
page share these persisted decisions. A Canva connection is not needed to review.

The server validates PNG size (10 MB maximum), signature, 1080 × 1350 dimensions,
and decoding/checksums using pngjs. SHA-256 filenames identify exact uploaded
bytes. Review metadata stores the image hash, caption snapshot, status, revision,
and timestamp. A new image or caption resets the decision; unchanged reimports
preserve it. Both replacement and decision writes require the shown revision.
The user must verify that depicted scores, date, opponent, and game photo are
appropriate; decoding is not an automated visual fact check.

The browser loads the saved image before enabling approval; Needs review remains
available when the image is unavailable. A selected replacement must be imported
or cleared before deciding on the existing post. Conflicts reload the current
review without applying the stale action. Lost write replies trigger reads,
never automatic repeated uploads/decisions. Refresh failures disable decisions
until saved state is loaded again. Preview object URLs are released on refresh
or page exit, with a fresh load when returning through browser page caching.

Runtime files remain Git-ignored:
- `data/celtics-post-reviews.json`: validated version-1 review metadata.
- `data/celtics-post-images/<sha256>.png`: immutable, validated PNG artifacts.

Images are written completely before publication under their hash and are reused
on identical imports. Corrupt existing artifacts are rejected, not overwritten.
Review metadata saves use temporary-file replacement and a per-instance promise
queue. This is not coordination across multiple independently running services.
Old images and artifacts left after a conflict are retained; no automatic cleanup
or deletion of approved material is implemented.

Live acceptance passed Mac import/preview/caption/source/approval and refresh,
iPhone shared decisions, stale-decision rejection, replacement resetting approval,
identical reimport preserving it, restart persistence, and service-down recovery.
The full root test suite, TypeScript, browser syntax, and whitespace checks passed.
No Canva editor bundle changed in this milestone. Manual transfer remains required;
there is no watcher, automatic photo choice, unattended composition, or publishing.

## Milestone 38: uploaded editor bundle

The editor has an explicit environment-file-free `npm run build` script producing
one `dist/app.js` with embedded CSS/assets and a 5 MB cap. The 1.13 MB bundle was
uploaded to the existing draft app, and Preview options → JavaScript bundle
rendered successfully with Canva's bundle-not-localhost confirmation. The app was
not publicly submitted. The existing Development URL remains for optional development
(clear failed to save); the preview source was explicitly switched to the bundle.
The user passed app reopening, normal-copy JSON import, inspect/fill, PNG field/outline
checks, and repeat opening with the port-8080 server stopped. Milestone 38 is complete
for this uploaded-draft-app scope; no public marketplace release was submitted. Port 3210 remains
the separate JARVIS service. Build/upload instructions are in the editor README.
