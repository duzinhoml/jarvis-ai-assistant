# Milestone 42: unattended Canva preparation feasibility

Status: on-demand local post preparation implemented and accepted.
Reviewed December 17, 2026. Canva editor automation was not established; the
working route composes approved exported artwork locally, then saves for review.

## Implemented outcome

The user approved recovered digit and label fonts, 6.8-point cream/2-point green
score strokes, thinner date outlines, CELTICS/FINAL vertical alignment, long-name
fitting, and the unfiltered photo composition. Versioned artwork, texture, font
subsets and layout are packaged under `src/celtics/assets/scorecard-v1`.

The dedicated Python worker renders game fields and a supplied photo. The
TypeScript bridge validates saved-game text, bounds output, supports cancellation
and a timeout, and validates the resulting PNG. The browser's Prepare post action
uploads PNG/JPEG bytes; the server creates and removes a temporary photo and
passes the result through existing revision-aware review storage. Approval stays
manual. The existing Canva copy/editor/import workflow remains available.

User-run acceptance passed preparation and visual appearance, shared iPhone
review, cross-device stale-decision rejection, damaged-photo failure and valid
retry, filename display, and restart persistence. Automated tests cover worker,
bridge, service, upload routes, and browser behavior. Runtime setup is documented
in `src/celtics/renderer/README.md`.

Playwright and the unused opening-proof script were retired. The ignored browser
profile is not used or inspected by this implementation. No watcher, automatic
photo discovery, sleep-time execution, filters, or publishing was added.

The sections below retain investigation history. Their provisional/pending notes
describe intermediate proofs and are superseded by this accepted outcome.

## Acceptance target

Use one existing verified game and one approved supplied photo. Prepare a separate
copy with both layers of each score, opponent nickname, date, FINAL, and the photo;
export a 1080 × 1350 PNG and attach it to the existing JARVIS review flow. Preserve
the approved artwork and effects. Preparation must require no editor operation
after the test starts. Leave the master and production manual workflow unchanged.
Automatic game watching, photo discovery, filters, and publishing are out of scope.

## Evidence

| Path | Evidence | Current conclusion |
| --- | --- | --- |
| Existing editor SDK | Production code fills text and photo using `openDesign` inside Canva. Prior live PNG checks preserved effects. | Works with editor interaction; not a server-side renderer. |
| SDK export | `requestExport` opens Canva's export flow; Milestone 40 required user confirmation. | Current implementation is interactive. |
| MCP text edits | Earlier project tests lost native score effects in exported PNGs. That editing path was retired. | An available text-edit tool alone is not evidence of fidelity. No new live text-edit retest was performed in this preflight. |
| Autofill | Current Canva documentation excludes Free. Read-only inspection of master DAHd6Ub6LWo returned no dataset fields, four 444 layers, OPPONENT, sample date, FINAL, and one 1080 × 1350 page. | Not a ready route for the user's last-confirmed Free setup. An empty dataset response does not establish account entitlement. |
| Remote export | Canva documents MCP export on all plans, with plan-dependent limits. | Export availability does not solve the earlier composition step. |
| Persistent editor worker | Canva apps run in editor iframes and can be suspended. Suspended apps must not access user data or perform operations such as uploads. | Leaving an app tab open is not proof of a reliable unattended worker. |
| Browser-controlled editor | Not tested in this milestone. | May be investigated separately; depends on a running browser/session and must pass repeatable composition/export tests. It would not establish operation while the Mac sleeps. |

No master edits, copies, paid-plan changes, credential reads, or production source
changes were made for this preflight.

## Free-plan browser proof: initial setup

After choosing to stay on Free, one disposable copy was created: DAHeAPSuX8E.
Read-only inspection confirmed one 1080 × 1350 page and four 444 layers. The master
remains DAHd6Ub6LWo and is never the browser-proof target. The user installed
Playwright. The initial `src/canva/browserProof.ts` script opens only the disposable
copy in installed Chrome with a separate, ignored profile. It does not fill,
upload, export, read session values, or load environment files. The user must run
it and handle sign-in. Closing its browser or Ctrl+C ends the experiment. The
profile is managed by Chrome; do not inspect its contents or commit it.

That opening-only script was retired after the local compositor route succeeded;
it is no longer a project command.

The user ran the opening proof. Verification-code attempts were blocked and Google
sign-in repeatedly challenged the automation-controlled browser. The user confirmed
the copy still opens in normal Chrome. The browser experiment is paused; no
verification bypass, copied normal-browser profile, or automated composition/export
success is claimed. Do not inspect the proof profile or its session values.
This chat's tab-automation host was unavailable, so agent computer-use operation
was not counted as a JARVIS-runnable automation proof.

## Current route: compositor using exported Canva artwork

The user agreed to investigate this route while remaining on Free. Canva stays the
artwork master and the existing manual pipeline remains available. No renderer is
selected and no approved artwork has been redrawn or replaced.

First obtain an unflattened PDF export of disposable copy DAHeAPSuX8E, with no game
photo and no crop marks/bleed. Inspect whether the exact frame, logo, texture,
lettering, and effects survive as reusable content. PDF export is an investigation,
not a guarantee of extractable vectors, complete font glyphs, or transparent assets.
Current placeholder text may leave only a subset of font glyphs; further deliberate
asset preparation may be needed after inspection.

The initial gate is fidelity: reuse original artwork and text appearance in a
disposable rendered PNG before connecting any new compositor to saved drafts or
reviews. Automatic photo selection and game-end monitoring remain outside this proof.

## First PDF inspection

The supplied `JARVIS  Copy of Main Scorecard.pdf` has one 810 × 1012.5 pt page,
rendering at 1080 × 1350 pixels. It retains eight text operations, 41 drawing
objects, and six image resources. Visual rendering retains the scorecard layout,
logo, texture, and layered 444 outlines. No source artwork was redrawn.

The original export paints a white full-page rectangle. A temporary derivative
removed only that separately identified initial rectangle, leaving all remaining
content intact. Its photo area above y=850 is fully transparent and the panel
center remains opaque. Compared over white, 712 pixels differ by more than one
channel value; the largest channel difference is 3/255. This is promising static
art reuse, not a claim of pixel-identical final compositing or clean edges over
every photo. The source PDF is unchanged. Proof artifacts are under ignored tmp/pdfs.

Embedded fonts are subsets: Barlow-BlackItalic has 17 glyphs including .notdef;
SportsWorld has only .notdef and digit 4. Arbitrary dates, names, and scores cannot
yet be generated from these subsets. Next obtain styled character coverage on
disposable pages: score digits 012/345 and 678/909, the uppercase alphabet split
between opponent labels, and date-font digits/punctuation. Keep fonts and effects
unchanged and export unflattened PDF before further renderer work.

## Character coverage and first dynamic digit proof

The second supplied PDF has two pages: 012/345 and 678/909, with uppercase sample
labels and date digits/punctuation. Both score layers survive the exports. Its
SportsWorld subset now includes all ten digits; Barlow-BlackItalic includes A-Z,
0-9, comma, period, hyphen, and apostrophe. Space metrics/glyph were recovered from
the first export. Wrapped sample-label letters remain present in the font data.

An isolated temporary proof rendered 115 and 105 using the recovered score font,
original font size/baselines/centers, and original cream/green outline colors and
stroke widths. Frame, logo, FINAL, original sample opponent/date, and texture are
reused from the original PDF. Only original score drawing groups and the white
page background were removed. The original texture overlay was reapplied after
the generated digits. One renderer-specific stroke-width scaling error was
corrected before the final PNG was visually inspected.

`tmp/pdfs/score-digits-115-105-proof.png` is a 1080 × 1350 transparent digit-only
proof, not a completed or verified game post: OPPONENT and SEP 27, 2020 deliberately
remain unchanged. Visual acceptance of digit shapes, outlines, and spacing is
pending. A reusable implementation, dynamic label/date effect matching, photo
compositing, and repeatability/failure checks still need work. Nothing was wired
into production, saved reviews, or Canva.

The user found the digit proof's green outline too thick and outer cream too thin.
A provisional v2 changes only score text strokes: green 4.2072 to 3.2 pt and cream
6.3745 to 6.8 pt. `tmp/pdfs/score-digits-115-105-proof-v2.png` remains 1080 × 1350
with a transparent photo area. Visual acceptance of these adjusted weights is pending.

The user requested a further small reduction to green. Current v3 uses green
2.8 pt with cream unchanged at 6.8 pt; the latest preview is
`tmp/pdfs/score-digits-115-105-proof-v3.png`. Visual acceptance remains pending.

Current v4 follows the user's request for equal thin visible bands: green stroke
2.0 pt and underlying cream stroke 4.0 pt. Since strokes are centered, each
visible band is approximately 1.33 px at the final size. Preview:
`tmp/pdfs/score-digits-115-105-proof-v4.png`; acceptance is pending.

Current v5 thickens only the outer cream stroke to 5.2 pt, with green retained
at 2.0 pt. Latest preview: `tmp/pdfs/score-digits-115-105-proof-v5.png`.
The user's visual acceptance is pending.

Current v6 combines v3's cream stroke (6.8 pt) with v4's green stroke (2.0 pt),
as requested. Preview: `tmp/pdfs/score-digits-115-105-proof-v6.png`.
Acceptance remains pending.

## Closeout scope

The Free-plan requirement is preserved by local composition from approved exports.
Future automated photo discovery or game-end monitoring needs its own scope and
acceptance tests. This milestone does not establish an unattended Canva editor
session or an always-on service while the Mac sleeps.

## Sources

- [Canva Autofill availability](https://www.canva.com/help/autofill/)
- [Autofill REST guide](https://www.canva.dev/docs/apps/rest-apis/autofill-guide/)
- [MCP tools and plan availability](https://www.canva.dev/docs/apps/mcp/tools/)
- [How editor apps work](https://www.canva.dev/docs/apps/integrating-canva/)
- [Suspension rules](https://www.canva.dev/docs/apps/design-guidelines/suspension/)
- [Export API](https://www.canva.dev/docs/apps/api/latest/design-request-export/)
