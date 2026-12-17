# Approved scorecard assets

These assets preserve the user's Canva artwork exported in the two supplied
`JARVIS  Copy of Main Scorecard` PDFs. They are not a redesigned SVG template.
The approved baseline is the local Nets 115–105 proof dated December 13, 2026.
That matchup is verification input only; no game text is painted into the assets.

- `artwork.pdf`: transparent, one-page static artwork at 810 × 1012.5 PDF points.
  Contains the frame, logo, green panel, nameplates, shamrock, CELTICS and FINAL.
  Scores, opponent nickname, date, and final texture pass are omitted.
- `texture.pdf`: original transparent texture pass; composite after game text.
- `scores.ttf`: recovered exported SportsWorld digit subset (0–9).
- `labels.ttf`: recovered exported Barlow-BlackItalic subset, with uppercase
  A–Z, digits, spaces and the punctuation needed by the approved fields.
  These are exported subsets, not complete font distributions.
- `layout.json`: approved geometry, colors, text effects and asset SHA-256 hashes.
  Coordinates and stroke widths are PDF points, with text positions measured
  from the top-left. Render at 4/3 scale for a 1080 × 1350 PNG.

Keep Boston on the left. Fit long opponent nicknames by reducing label size,
without resizing the nameplate. Keep FINAL static for all completed games.
Scores use a 6.8-point cream stroke beneath a 2-point green stroke. The date's
stroke is 0.035 times its font size. Original CELTICS and FINAL lettering includes
the user's approved vertical alignment corrections.

Packaging was checked by rendering the same Nets fields and comparing every
RGBA pixel against the accepted transparent proof: zero channel differences.
This does not yet constitute a production renderer or automatic preparation.
No photo, saved game record, approval, credential, or Canva session is included.
