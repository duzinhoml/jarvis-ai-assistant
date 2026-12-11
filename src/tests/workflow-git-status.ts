import { test } from "node:test";
import assert from "node:assert/strict";
import { parseGitStatus } from "../workflows/gitStatus.js";

const hash = "a".repeat(40);
const output = (...records: string[]) => records.join("\0") + "\0";
const ordinary = (xy: string, path = "synthetic.ts") =>
  `1 ${xy} N... 100644 100644 100644 ${hash} ${hash} ${path}`;
const renamed = (xy: string, path = "new name.ts") =>
  `2 ${xy} N... 100644 100644 100644 ${hash} ${hash} R100 ${path}`;

test("Git parser summarizes a clean branch and ignores additional headers", () => {
  assert.deepEqual(parseGitStatus(output(
    `# branch.oid ${hash}`, "# branch.head feature/status", "# branch.upstream origin/main",
    "# branch.ab +2 -1", "# future.header synthetic",
  )), { branch: "feature/status", stagedFiles: 0, unstagedFiles: 0, untrackedFiles: 0 });
});

test("Git parser recognizes detached HEAD and a branch before its first commit", () => {
  assert.equal(parseGitStatus(output("# branch.head (detached)"))?.branch, null);
  assert.equal(parseGitStatus(output("# branch.oid (initial)", "# branch.head main"))?.branch, "main");
});

test("Git parser counts staged, unstaged, and mixed changes independently", () => {
  assert.deepEqual(parseGitStatus(output("# branch.head main",
    ordinary("M."), ordinary(".M"), ordinary("MM"), ordinary("A."), ordinary(".D"),
    "? new file.ts", "? another.ts", "! ignored-directory/",
  )), { branch: "main", stagedFiles: 3, unstagedFiles: 3, untrackedFiles: 2 });
});

test("Git parser consumes rename original paths without interpreting their prefixes", () => {
  for (const originalPath of ["? original.ts", "# branch.head misleading", "1 M. misleading", "old\nname.ts"]) {
    assert.deepEqual(parseGitStatus(output("# branch.head main", renamed("RM"), originalPath,
      ordinary(".M"), "? actual-untracked.ts")),
    { branch: "main", stagedFiles: 1, unstagedFiles: 2, untrackedFiles: 1 });
  }
});

test("Git parser handles copy entries and filenames containing spaces or newlines", () => {
  const copy = renamed("C.", "two  spaces\nand newline.ts").replace("R100", "C100");
  assert.deepEqual(parseGitStatus(output("# branch.head main", copy, " original.ts ",
    ordinary(".M", " leading and trailing "), "? newline\nfile.ts")),
  { branch: "main", stagedFiles: 1, unstagedFiles: 1, untrackedFiles: 1 });
});

test("Git parser rejects missing, empty, or duplicate branch headers", () => {
  for (const content of ["", output("? synthetic.ts"), output("# branch.head "),
    output("# branch.head main", "# branch.head other"),
    output("# branch.head (detached)", "# branch.head (detached)"),
  ]) assert.equal(parseGitStatus(content), undefined);
});

test("Git parser rejects truncated or malformed tracked records and missing rename paths", () => {
  for (const record of ["1 M. ", "1 M. metadata", ordinary("X."), ordinary("M"),
    ordinary("MMM"), ordinary("M.", ""), renamed("R.", ""),
  ]) assert.equal(parseGitStatus(output("# branch.head main", record)), undefined);
  assert.equal(parseGitStatus(output("# branch.head main", renamed("R."))), undefined);
  assert.equal(parseGitStatus(output("# branch.head main", renamed("R."), "")), undefined);
  assert.equal(parseGitStatus("# branch.head main"), undefined);
});

test("Git parser refuses conflicts and unknown records instead of claiming a clean repository", () => {
  for (const record of ["u UU synthetic conflict metadata", "unknown record", "? ", "! ", ""]) {
    assert.equal(parseGitStatus(output("# branch.head main", record)), undefined);
  }
});
