# React browser UI — default interface

The redesign was developed and reviewed in `redesign/react-browser` at `/private/tmp/jarvis-react-browser`, then integrated into the `main` working tree on explicit request. Workspace and Celtics Studio are now the default root interface. Integration preserved the previously uncommitted automatic-dropdown changes. No commit or push was performed automatically.

## Normal startup

Run `npm start` from the main JARVIS checkout, then open the usual JARVIS or private Tailscale URL. The command builds the React assets and starts the existing launcher. After updating an already-running checkout, restart JARVIS and reload the browser once. No feature flag, separate frontend server, new credentials, or Tailscale reconfiguration is needed. Actual saved games and notes come from the existing backend. The old interface is available only at `/legacy` for Canva management.

Normal startup never imports the preview service or its sample records. Existing data, access controls and scorecard artwork were not changed. The running JARVIS process was not restarted during integration.

## Safe preview

```sh
npm run preview:ui
```

Open **http://127.0.0.1:4321**. Workspace is `/#/workspace`; Celtics Studio is `/#/studio`. Stop this optional preview with Ctrl+C. It does not use port 3210, load environment files, start voice, query ESPN/Instagram/Canva, or read/write live drafts and notes. The PREVIEW badge marks the fixture-only application. Actions update in-memory fixtures only; restarting resets them. Use `npm start` for real JARVIS, and `npm run preview:ui` only for sample data.

On request, an offline snapshot of the latest saved Celtics–Jazz game (144–129, December 18) was added to the preview alongside the original sample, with a matching scorecard over the synthetic background. This one-time copy contains game facts only; runtime isolation is unchanged.

The optional preview is deliberately loopback-only. The default app serves from the existing backend and Tailscale URL without a second frontend service.

## Pages and state

- **Workspace:** session goal, prepare/cancel, run steps, project briefing, handoff editing and explicit saving. A stale handoff save retains local text and lets the user compare, keep edits against the latest revision, or explicitly replace them.
- **Celtics Studio:** watcher controls, verified saved games, manual final verification/cancellation, uploaded photos or @celtics candidates, staging, approved-artwork composition, caption copying, post decisions and PNG download. Publishing remains manual. Existing Canva management is available at `/legacy` under the unchanged access controls.
- Desktop uses a compact left sidebar and adjacent Studio controls/preview. At mobile widths it uses bottom navigation and stacked Studio panels.
- Hash navigation keeps both page models mounted. Staged photos and unsaved handoff notes survive navigation; leaving/reloading the application warns about unsaved work where supported by the browser. Switching games with a staged photo requires explicit confirmation.
- Watcher polling merges missing games into the saved-game list. On startup and while Studio is untouched, the newest verified game becomes the active selection automatically. Explicitly choosing an older game, staging a photo, browsing photo candidates, or acting on a review pins that work instead. A manual switch back to the newest game resumes following latest until further photo/review work begins. New options still appear while work is pinned, without clearing photos or reloading the active review.
- Mutations retain the existing workflow header, revision checks, methods and endpoints. Failed write acknowledgments trigger reads instead of automatic repeated writes. No API or source-verification rules were changed.
- Photos and generated images use owned object URLs that are released when replaced or disposed. Preview limits remain eight images / 40 MiB. A selected downloaded photo can be used after the server cache expires, consistent with the previous browser.

## Build and checks

```sh
npm run build
npx tsc --noEmit
npm test
PLAYWRIGHT_BROWSERS_PATH=/private/tmp/jarvis-react-browsers npm run test:ui
```

`npm start` builds the frontend before starting the existing launcher. `npm test` also builds first. The fixed `/ui/app.js` and `/ui/app.css` routes inherit the existing host restriction and serve no-store assets; POST origin/header checks remain unchanged.

Browser tests run against the synthetic preview, with a saved game, real approved-renderer scorecard fixture, synthetic background, and simulated watcher update. Projects cover desktop Chromium at 1440×1000 and iPhone 13 dimensions (390×664 CSS viewport) in both Chromium and WebKit. They verify layout/no horizontal overflow, navigation preservation, automatic dropdown updates without refresh, handoff conflicts, photo-source failure recovery, preparation/manual approval, clipboard content, downloads, cancellation and conflicting post writes. This is browser emulation, not a physical-iPhone or live-account test.

Review also covers saved-image failure: approval is blocked until a successful refresh. The game selector has a consistent 44-pixel minimum tap target in mobile WebKit. Existing root tests include a new check that the compiled assets are served byte-for-byte from fixed paths under the original host restrictions.

Final result: **895 root tests and 33 browser acceptance tests passed**, along with the production bundle build, TypeScript, formatting and whitespace checks. These tests were rerun successfully after integration into main. Desktop and mobile screenshots were visually reviewed. Isolation was verified before integration; the existing four uncommitted dropdown implementation/test files are still byte-for-byte unchanged. README and checkpoint were deliberately updated for main. The pre-integration changes are backed up at `/private/tmp/jarvis-before-react-integration.patch`.

Screenshots are in `tmp/desktop-workspace.png`, `tmp/desktop-studio.png`, `tmp/iphone-workspace.png`, `tmp/iphone-studio.png`, and their `iphone-webkit-*` equivalents. The HTML browser report is `tmp/ui-report/index.html`. Generated bundles, reports and screenshots are ignored.

## Implementation

- `src/web/ui/main.tsx`: React layout, navigation and page components.
- `src/web/ui/model.ts`: typed state, polling, revision-aware actions and staging lifecycle.
- `src/web/ui/api.ts`: same-origin HTTP adapter and runtime boundary validation.
- `src/web/ui/style.css`: charcoal shell, cyan Workspace, green Studio, responsive layouts.
- `scripts/build-web.mjs`: local esbuild bundle; no remote fonts, CDN runtime or additional production server.
- `src/web/preview.ts`: separate synthetic fixture service, never imported by production startup.
- `e2e/browser.spec.ts`: browser acceptance suite.

The scorecard renderer, original fonts, logo and artwork were not edited. User-run integrated checks passed on Mac and iPhone, including a real final appearing automatically after ESPN updated and the next watcher check, followed by photo retrieval and post preparation. Newest-game selection on opening also passed live. Automatic activation of a new final while idle remains a deferred live check, accepted as follow-up rather than an implementation blocker; its simulated browser tests pass. No source-verification or backend behavior changed for that rule. This UI follow-up is closed with Milestone 44; Milestone 45 is planned separately.
