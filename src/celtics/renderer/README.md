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
