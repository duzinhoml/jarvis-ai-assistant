import { type ProjectCheckpoint } from "./types.js";

const checkpointHeadings = new Map<string, keyof ProjectCheckpoint>();
checkpointHeadings.set("Current milestone and goal", "milestone");
checkpointHeadings.set("Last completed step", "lastCompletedStep");
checkpointHeadings.set("Next small step", "nextStep");
checkpointHeadings.set("Known blockers", "blockers");

export const parseProjectCheckpoint = (
  content: string,
): ProjectCheckpoint | undefined => {
  const parsedContent = content.split(/\r?\n/);
  const sections: Partial<ProjectCheckpoint> = {};
  let currentSection: keyof ProjectCheckpoint | undefined = undefined;

  for (const line of parsedContent) {
    const trimmedLine = line.trim();
    if (trimmedLine.startsWith("## ")) {
      const extractedText = trimmedLine.slice(3).trim();
      currentSection = checkpointHeadings.get(extractedText);
      if (currentSection && sections[currentSection] !== undefined)
        return undefined;

      if (currentSection !== undefined) sections[currentSection] = "";

      continue;
    }

    if (currentSection === undefined) continue;

    sections[currentSection] = (sections[currentSection] ?? "") + `${line}\n`;
  }

  const milestone = sections.milestone?.trim();
  const lastCompletedStep = sections.lastCompletedStep?.trim();
  const nextStep = sections.nextStep?.trim();
  const blockers = sections.blockers?.trim();

  if (!milestone || !lastCompletedStep || !nextStep || !blockers)
    return undefined;

  return { milestone, lastCompletedStep, nextStep, blockers };
};
