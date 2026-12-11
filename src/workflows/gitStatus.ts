import type { GitStatusSummary } from "./types.js";

export const parseGitStatus = (
  content: string,
): GitStatusSummary | undefined => {
  if (!content.endsWith("\0")) return undefined;

  const records = content.split("\0");
  records.pop();

  const summary: GitStatusSummary = {
    branch: null,
    stagedFiles: 0,
    unstagedFiles: 0,
    untrackedFiles: 0,
  };

  let branchSeen: boolean = false;

  for (let i = 0; i < records.length; ++i) {
    const record = records[i];
    if (!record) return undefined;

    if (record.startsWith("# branch.head ")) {
      if (branchSeen) return undefined;

      const branch = record.slice(14);
      if (!branch) return undefined;

      summary.branch = branch === "(detached)" ? null : branch;
      branchSeen = true;

      continue;
    }

    if (record.startsWith("# ")) continue;

    if (record.startsWith("? ")) {
      if (record.length <= 2) return undefined;
      summary.untrackedFiles++;
      continue;
    }

    if (record.startsWith("! ")) {
      if (record.length <= 2) return undefined;
      continue;
    }

    if (record.startsWith("1 ") || record.startsWith("2 ")) {
      const xy = record.slice(2, 4);
      if (record[4] !== " " || !xy.match(/^[.MADRCT]{2}$/)) return undefined;

      const fields = record.split(" ");
      const pathIndex = record.startsWith("2 ") ? 9 : 8;
      if (fields.length <= pathIndex) return undefined;

      if (!fields.slice(pathIndex).join(" ")) return undefined;

      if (xy[0] !== ".") summary.stagedFiles++;
      if (xy[1] !== ".") summary.unstagedFiles++;

      if (record.startsWith("2 ")) {
        const originalPath = records[i + 1];
        if (!originalPath) return undefined;
        ++i;
      }

      continue;
    }

    return undefined;
  }

  return branchSeen ? summary : undefined;
};
