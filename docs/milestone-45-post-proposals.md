# Milestone 45 — Manual photo choice, captions and Instagram publishing

Status: complete. Scope updated by the user: remove all automatic background selection. Keep @celtics filtering and manual photo choice, add editable captions and explicit publishing from both Final Score and Gameday. No app cloud deployment.

## Implemented

- Removed the automatic proposal pipeline, watcher composition, visual assessment and proposal controls. The final-score watcher continues to verify/save games and update the dropdown.
- Both post types have a persistent revision-aware caption editor. Changed text requires approval again, survives navigation, and is preserved on conflicts. Original Gameday fact binding remains available for freshness checks.
- Publishing is a separate explicit action and confirmation to @celticshustle. Preparation, approval, download and watching never publish.
- Temporary signed Cloudinary JPEG uploads support Instagram fetching while Studio stays private on the Mac. No public Studio endpoint, extra local port, Render deployment or Tailscale Funnel is added.
- A persistent journal reserves requests, prevents duplicate publishing, locks in-flight post mutations, records confirmed results and blocks resending uncertain outcomes. Status reconciliation only reads the existing Instagram container. Temporary image cleanup is retried while JARVIS runs.
- Existing posts and scorecard artwork are preserved. Final Score and Gameday remain independently keyed for publishing.

## Validation and live acceptance

Final root suite: 965 passing tests; browser suite: 51 checks across desktop/iPhone Chromium/WebKit, including 12 manual-publishing/caption cases. TypeScript/build and 22 Python renderer/decoder/JPEG checks pass. Provider and browser automated tests are simulated and do not publish. The user separately completed a real Final Score publish and confirmed refresh/reselect persistence, a disabled publish button and a working post link. The live journal records a published Final Score with a link and zero pending temporary images.

Milestone complete: the user confirmed live Final Score and Gameday publishing, including persistence, post links and duplicate protection. A read-only journal check confirms both post kinds are published with links and zero pending temporary-image cleanups. See [setup and recovery](instagram-publishing.md).

## Outside scope

Automatic publishing/scheduling, automatic photo selection, News/IR implementation, cloud execution, filters, editing/deleting Instagram posts and automatic force-retry of uncertain publishing calls.
