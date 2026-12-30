# Celtics Hustle caption generation

Newly generated Final Score and Gameday drafts use the requested #DifferentHere #Celtics #BleedGreen format. Existing saved captions, prepared/approved posts and manual edits are preserved; no draft deletion or data migration is required. Restart normally to load the updated builders. Newly verified/prepared posts use the new format; reopening an old post does not rewrite its caption.

## Final Score

`src/celtics/caption.ts` retains `bostonCeltics`, `opponent` and the overtime-aware `finalLabel`. Boston's score is always first; only wins include the shamrock. The result paragraph optionally includes Boston's points leader, then a streak sentence. A current win streak of at least three adds “That's N straight for Boston.” A loss ending at least five consecutive wins adds “The N-game win streak comes to an end.” The question and hashtags are separate paragraphs. Missing optional facts leave no placeholder text or extra empty paragraphs.

`src/celtics/captionContext.ts` derives facts from the ESPN schedule and scoreboard already fetched by the existing verification flow. It adds no new endpoint or per-caption API request:

- Streaks use chronological completed Celtics results in the applicable season/competition, not the sparse list of saved drafts. Preseason wins do not inflate regular-season streaks; later games do not affect a historical caption. Postponed/cancelled games are skipped. Incomplete, duplicate or unclassified intervening results suppress the optional claim. A season-opening run is counted only with identified full-season data; unidentified all-wins fragments do not establish an exact streak.
- `topPerformer` is Boston's points-category leader, never the opponent's scorer or a rating/rebounds/assists leader. Names, integer points, team association and display/value agreement are checked against the verified game. One valid feed can supply the leader if the other omits it; conflicting valid source leaders are omitted. Missing or invalid player data never prints undefined.
- Optional validated `captionContext` is saved with new Final Score drafts so caption validation is reproducible. Old exact caption formats remain readable, while arbitrary modified captions and malformed context are still rejected. This does not alter immutable verified game facts or existing published/edited reviews.

## Gameday

`buildGamedayCaption` remains in `src/celtics/gameday/service.ts`. The heading uses the existing total records and opponent nickname, with Boston first and home VS / away AT. A verified pregame streak of at least three controls the home/road storyline and the N+1 question. Otherwise it uses the parquet/road sentence and “Who's taking this one?”

The details block contains the Eastern date, arena and location, ET tipoff, and comma-separated viewing options only when present. The old ESPN viewing boilerplate and no-viewing-information sentence are gone. Ordinary Regular Season/Preseason labels are omitted from the caption. Playoffs/Finals labels remain; explicit NBA Cup source notes add a caption-only NBA CUP label. The graphic's existing season label/artwork is unchanged. Gameday validation, persistence and freshness revisions include derived caption facts, so changed facts still require preparing/reviewing the current version.

## Checks and examples

Tests cover the three-win/five-win thresholds, home/away and win/loss ordering, overtime, same-team points leaders, invalid/missing/conflicting data, season boundaries, historical cutoffs, optional viewing lines, special events, old-draft compatibility, persistence and end-to-end source-derived caption generation. Browser regression covers existing manual photo selection, caption editing and manual Instagram publishing.

[Six generated examples](caption-examples.md) use synthetic fixtures, not claims about actual game results, player performances or viewing schedules.
