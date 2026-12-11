import type { ProjectCheckpoint, GitStatusSummary } from "./types.js";

export const MAX_BRIEFING_SECTION_CHARACTERS: number = 160;

export const formatBriefingSection = (content: string): string => {
  const normalizedContent = content.trim().replace(/\s+/g, " ");
  if (normalizedContent.length <= MAX_BRIEFING_SECTION_CHARACTERS)
    return normalizedContent;

  const preview = normalizedContent.slice(
    0,
    MAX_BRIEFING_SECTION_CHARACTERS - 3,
  );
  const lastSpaceIndex = preview.lastIndexOf(" ");
  const shortenedContent =
    lastSpaceIndex > 0 ? preview.slice(0, lastSpaceIndex) : preview;

  return shortenedContent + "...";
};

export const buildCheckpointBriefing = (
  checkpoint: ProjectCheckpoint,
): string => {
  return `Current milestone: ${formatBriefingSection(checkpoint.milestone)}
    Last completed step: ${formatBriefingSection(checkpoint.lastCompletedStep)}
    Next step: ${formatBriefingSection(checkpoint.nextStep)}
    Known blockers: ${formatBriefingSection(checkpoint.blockers)}`;
};

export const buildGitStatusBriefing = (summary: GitStatusSummary): string => {
  const branchLabel =
    summary.branch === null
      ? "detached HEAD"
      : formatBriefingSection(summary.branch);

  return `Git branch: ${branchLabel}
    Staged files: ${summary.stagedFiles}
    Unstaged files: ${summary.unstagedFiles}
    Untracked files: ${summary.untrackedFiles}`;
};
