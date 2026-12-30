# Manual Instagram publishing from Celtics Studio

Final Score and Gameday now use the same manual flow:

**Select game → retrieve filtered @celtics photos → choose a photo yourself → prepare the post → edit/save its caption if desired → approve the saved version → Publish to Instagram → confirm.**

The final-score watcher still retrieves verified games and updates the dropdown. It never chooses a background, assesses photos with OpenAI, prepares a post unattended or publishes. The former proposal service, controls, visual-assessment code and tests were removed. Old proposal audit data is not read, replayed or deleted. Existing prepared images, game drafts and saved reviews remain usable. No scorecard artwork or photo filters changed.

## Captions

Prepare a post before editing its caption. The editor supports 1–2200 characters, including line breaks. **Save caption** persists the text with a revision check; changes reset approval to awaiting review. Approval/publishing stay disabled while there are unsaved caption edits or a staged replacement photo. Switching pages or post types preserves unsaved text; switching games retains each game's local edits. Closing/reloading warns about unsaved text. Saved edits persist across restart.

A conflict keeps the local text. Copy it if needed, refresh the saved review and explicitly choose **Use saved caption** to discard local edits. Saving identical text does not revoke approval. An image replacement preserves the edited caption if the verified generated facts have not changed. Gameday retains its original generated caption separately as a freshness binding, so custom wording does not bypass game/record verification. Newly changed facts require a new prepared review.

Captions are displayed as text. JARVIS does not interpret HTML or silently add the source URL to edited/copied text. You are responsible for reviewing any manually introduced claims, hashtags or links.

## Temporary image hosting; JARVIS stays on your Mac

Instagram fetches image posts from a publicly reachable URL and supports JPEG for this flow. A private Tailscale address cannot supply that URL. Only the approved finished image is temporarily uploaded to **Cloudinary** when you explicitly request publication. Studio, APIs, audio and local commands remain on the Mac; no Render deployment, public Studio URL or Tailscale Funnel is introduced.

1. Personally create a Cloudinary **Image and Video API** account at [Cloudinary](https://cloudinary.com/pricing). Its Free plan is subject to credit limits; monitor usage. No unsigned public upload preset is needed.
2. Privately configure these environment variable names in your existing local configuration: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. Do not put their values in chat, source code or screenshots. The assistant must not open or edit your `.env` or inspect credential values.
3. The existing `INSTAGRAM_ACCESS_TOKEN` must belong to the configured professional @celticshustle account and have `instagram_content_publish` plus the permissions required by your login setup. Existing photo-read access alone does not prove publishing permission. Handle any token update privately through Meta.
4. Restart JARVIS with the normal `npm start`. Until configuration is present, the publish button is disabled; download/copy and caption editing remain available.

The server verifies that the destination account is @celticshustle before uploading. No account identifier supplied by the browser can change the destination. Secrets are only used server-side and are never included in browser status, journals or error logs. Tests use synthetic request transports and do not read real configuration.

## Publishing and recovery

- Approving, preparing, retrieving games/photos, refreshing or downloading never publishes. The explicit button and confirmation authorize exactly the saved approved image/caption revision.
- The server converts that finished opaque 1080 × 1350 PNG into a high-quality JPEG for Instagram. The original PNG and artwork are unchanged. Transparent unfinished overlays are rejected rather than flattened into an unexpected background.
- `data/instagram-publishing.json` atomically reserves each post before outgoing work. Gameday and Final Score are separate post kinds even if they share a game ID. Only one publish job runs at a time; the Mac must remain running until it finishes.
- During preparing/publishing, saved image/caption/approval mutations for that post are blocked. Gameday details are checked again before publication.
- After Instagram's container reports FINISHED, the final publishing call is made once. A confirmed result shows **Published to Instagram** and a post link when Instagram returns one. Repeated clicks, refreshes and restarts do not publish that game/post kind again.
- Failures before publication allow **Retry publishing explicitly** after inspecting configuration and approval. The button requires confirmation again; it does not retry automatically.
- A lost final reply, interrupted publishing call or uncertain outcome blocks resending and editing. Use **Check publishing status**, which only reads the existing container. PUBLISHED resolves the record without a second publishing call. If it remains uncertain, inspect Instagram and use manual export as needed; there is intentionally no force-resend button.
- Duplicate protection covers publishing recorded by JARVIS. It cannot identify posts you published manually before this feature; check Instagram before publishing an older draft.
- Successfully published posts cannot be resent from JARVIS. Later local edits do not edit the Instagram post; manage an already-published post in Instagram itself.

Cloudinary deletion is requested after each attempt. A failed/unfinished cleanup remains in the journal and is retried by a one-minute sweep once the asset is an hour old, while JARVIS is running. Shutdown cancels work and preserves recovery records. Cleanup is best effort, not a provider-enforced expiry: if the Mac stays off, pending images remain hosted until cleanup succeeds after restart. Only JARVIS-generated temporary IDs are deleted; other Cloudinary assets and local saved post images are untouched. Single-instance operation is required; do not run multiple JARVIS servers against this journal.

## Verification

Automated tests cover caption validation, persistence, stale edits, approval reset, source-fact binding, both post types, explicit publication confirmation, host/origin/header guards, correct destination, temporary-host signatures/cleanup, provider failures, duplicate clicks, restart recovery and lost-acknowledgement reconciliation. Browser tests use only the isolated preview at port 4321 and fake providers. No live upload or Instagram publication is performed by those tests.

Before live acceptance, privately configure the hosting account and publishing permissions. On Mac/iPhone, select **one post you actually intend to publish**, inspect it, edit/save/approve the caption, and explicitly publish. Verify the image/caption and target account in Instagram, the stored post link, duplicate blocking after refresh and temporary-image cleanup. Repeat for the other post type when you have a real post to publish. No automatic test should create a public post.

Live Final Score acceptance passed: the user confirmed successful publication, persistence after refreshing/reselecting the game, duplicate blocking and a working Instagram link. A read-only journal check confirms the Final Score is published with a post link and no pending temporary image cleanups. The user also confirmed Gameday live acceptance. The journal confirms both Final Score and Gameday are published with post links and zero pending temporary-image cleanups. Milestone 45 is complete.

References: [Meta content publishing requirements](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Cloudinary upload API](https://cloudinary.com/documentation/image_upload_api_reference), [Cloudinary request signing](https://cloudinary.com/documentation/authentication_signatures), [Cloudinary Free-plan limits](https://cloudinary.com/documentation/developer_onboarding_faq_free_plan).
