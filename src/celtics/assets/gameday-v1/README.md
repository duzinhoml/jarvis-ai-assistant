# Gameday Canva artwork

Packaged from the user's unflattened `Gameday.pdf` export, page 2 of the approved photo-ready Canva design. The original design is untouched.

`artwork.pdf` retains the exact frame, logo, clipped grain, icons, static CELTICS and GAMEDAY lettering. Its explicit white page background, sample game text, and corresponding text-shadow images were removed from the PDF content stream. It contains no sample records, opponent, date, venue, time, or VS/AT text. The open photo area is transparent; the panel is opaque.

`labels.ttf` uses the same Barlow Black Italic Canva face as the existing scorecard subset, with the colon and en-dash glyphs restored from this export for ET tipoff times. `layout.json` specifies field placement and asset checksums. Dynamic text shrinks to fit bounded fields. Only the arena name is drawn, on a single line. Opponent and season labels are centered by their visible glyph bounds after text fitting; records sit 16 pixels lower. Both VS and AT use visible-glyph horizontal centering inside the circle, accounting for italic side bearings and the shadow. Television information is caption-only.

No filters are applied to photos. Photos are center-cropped to 4:5. Exports are 1080 × 1350 PNG; publishing remains manual.
