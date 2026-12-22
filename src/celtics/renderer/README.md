# Local Celtics renderer

`render.py` is a worker, not a web route or a scheduler. Its JSON stdin accepts
`photoPath` plus a `text` object with `boston`, `opponent`, `nickname`, `date`, and
`status`. The TypeScript caller must first validate the saved draft and derive
these fields using the existing game-text formatter. The worker does not verify
a game against ESPN itself.

On success, stdout contains only PNG bytes, 1080 × 1350, with a center-cover
photo crop and no filters. The original packaged artwork overlays that photo.
On failure, it exits 1 with a generic diagnostic on stderr and no image output.
It writes no files, review records, or approvals. FINAL remains static.

Use a dedicated Python virtual environment with `requirements.txt`. From the
repository root, set it up once:

```sh
python3 -m venv .venv/celtics-renderer
.venv/celtics-renderer/bin/python -m pip install -r src/celtics/renderer/requirements.txt
```

The environment is ignored by Git. No activation is needed: the TypeScript
bridge will invoke `.venv/celtics-renderer/bin/python` by its absolute path.
No environment or dependency installation occurs during normal requests.
The proof environment under `tmp/` is not a runtime dependency.

Check the installed runtime from the repository root:

```sh
.venv/celtics-renderer/bin/python -B src/tests/celtics-renderer.py
```

These Python checks are separate from `npm test`. The TypeScript bridge in
`../render.ts` invokes this runtime with piped JSON, validates the resulting PNG,
and enforces a 30-second timeout, cancellation, and a 10 MB output limit.
Bridge tests run with `node --import tsx --test src/tests/celtics-render.ts`.
The browser review panel sends raw photo bytes to
`POST /api/celtics/reviews/:draftId/render` with the existing workflow marker and
current review revision. The server manages a temporary photo, invokes the
render-to-review service, and removes the temporary file in a finally block.
Only one photo request is admitted at a time. Saved PNGs and decisions use the
existing review storage; rendering never grants approval.

## Downloaded-photo decoding

`photo_image.py` contains the shared decoder used by rendering and the separate
`decode_photo.py` worker. The latter reads raw PNG/JPEG bytes from stdin and emits
only a re-encoded PNG on stdout. It does not fetch or save images. Limits are
10 MB input/output, 40 million pixels, and 16,384 pixels per edge. PNG chunk
checksums and complete endings are checked before decoding; animated PNGs are
rejected. JPEGs must have an ending marker, and decoder warnings fail validation.
Pixels are decoded and converted to RGB when needed, without filters or resizing.
Re-encoding removes source text metadata. These checks establish decodability,
not game identity, image quality, or suitability of the eventual crop.

Run the photo checks separately:

```sh
.venv/celtics-renderer/bin/python -B src/tests/celtics-photo-image.py
```

The TypeScript bridge in `../photoDecode.ts` sends raw photo bytes to this worker,
enforces cancellation, a 30-second timeout and 10 MB output limit, then checks PNG
dimensions and CRC/decoding before returning the normalized photo and dimensions.
Synthetic bridge checks run with `node --import tsx --test src/tests/celtics-photo-decode.ts`.
Downloaded candidates are connected to browser previews and manual photo selection.

## Gameday

`gameday.py` uses the same Python environment and decoder with isolated assets in
`../assets/gameday-v1`. Its validated fields are opponent nickname, Boston and
opponent records, date, ET time, arena name (one line), season and VS/AT. Boston stays left.
The packaged Canva frame, logo and clipped grain are reused; the photo remains
unfiltered. TV/streaming information never enters the renderer.

Run `.venv/celtics-renderer/bin/python -B src/tests/celtics-gameday-renderer.py`.
The web route `/api/celtics/gameday/reviews/:draftId/render` also requires the
current game revision and revalidates the matchup before invoking this worker.
See [Gameday flow](../../../docs/celtics-gameday.md).
