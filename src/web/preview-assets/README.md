# Synthetic browser fixtures

`demo-photo.png` is a generated abstract court background, not a game photograph.
`demo-post.png` is the unchanged approved scorecard renderer's output over that background, using sample Celtics 115 / Nets 105 data and December 13, 2026.

These fixtures are served only by `src/web/preview.ts`. They are not live verified records, do not replace the scorecard template, and are not imported by production startup. The source renderer and all original artwork/font assets remain unchanged.

`recent-game.json` is an offline snapshot of the user's saved verified Celtics–Jazz game (144–129, December 18, 2026), copied on explicit request. `recent-post.png` renders those fields over the same synthetic background. The preview reads only this isolated snapshot, never the live draft store. Default preview startup includes this game and the original sample; the test reset endpoint retains its single-game baseline for deterministic tests.
