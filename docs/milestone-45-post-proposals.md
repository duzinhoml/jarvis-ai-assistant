# Milestone 45 — Automatic post proposals

Status: scoped for the next session; no implementation started.

## Goal

With an explicit opt-in, turn a newly verified Celtics final into one proposed post that the user can inspect on Mac or iPhone. Keep the Mac awake and JARVIS running. Approval, export and publishing remain manual.

## First implementation slice

Define a small proposal outcome model and a dependency-injected pipeline for one saved verified game. Prove the pipeline with synthetic checks and an explicit on-demand invocation before connecting it to the watcher. Reuse existing source verification, photo download/decoding, approved scorecard rendering, captions and persistent revision-aware review storage.

## Decisions to resolve before photo automation

- What evidence permits a photo to be associated with the game? Existing time-window matching and caption aliases only suggest relevance. Do not treat them as proof.
- What makes a candidate usable for the approved center-crop layout? Do not imply that a downloaded image is visually suitable merely because it decodes.
- If no candidate is confidently suitable, produce a visible needs-photo-selection outcome. Keep manual upload and candidate browsing available; do not invent certainty or fetch unrelated photos to fill the gap.

The first coding step is the proposal outcome/dependency types, once these decision rules are made explicit. Logging and user-facing wording will be supplied by the assistant, following the user's preference.

## Required behavior

- Automatic proposals are off by default and separately opt-in; enabling final-score watching alone must not silently enable composition.
- A verified final can lead to one awaiting-review proposal or an explicit request for photo selection.
- Repeated watcher checks and manual requests must not create duplicate proposals or repeat costly work automatically after uncertain outcomes.
- Existing approved or user-prepared posts are preserved. A replacement requires explicit user action and existing revision checks.
- Browser navigation and background updates must preserve an unsaved handoff, selected older game, staged photo and active review.
- Errors, unavailable photos and cancellation leave prior saved content usable. Shutdown cancels active work and disables automation on restart.
- Keep the source link and proposed photo provenance visible for review. Continue the approved factual caption format and unchanged scorecard artwork.

## Verification

Test a verified final, unverified result, no candidates, ambiguous relevance, damaged photo, download failure/retry, cancellation, repeated triggers, concurrent/manual changes, saved-review conflicts and restart behavior. Verify the proposal or fallback appears on Mac and iPhone without refreshing or clearing staged work. Confirm nothing is approved or published by automation.

## Outside this milestone

Instagram publishing, automatic approval, notifications, photo filters, cloud hosting, operation while the Mac sleeps, and a redesign of the scorecard.

## Deferred prior-milestone live check

The user confirmed newest-game selection on opening, and the real ESPN-final-to-draft-to-post flow on Mac/iPhone. Test automatic active selection of a newly finished game while Studio is idle at a later game end. Synthetic selection/preservation tests already pass; this is not an acknowledged implementation defect.
