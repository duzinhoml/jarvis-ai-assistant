import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type CodingSessionDependencies } from "./types.js";

const execFileAsync = promisify(execFile);

export const readGitStatus = async (
  workspacePath: string,
  signal?: AbortSignal,
): Promise<string> => {
  const child = await execFileAsync(
    "git",
    [
      "--no-optional-locks",
      "status",
      "--porcelain=v2",
      "--branch",
      "-z",
      "--untracked-files=all",
    ],
    {
      cwd: workspacePath,
      signal,
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 1024 * 1024,
    },
  );

  return child.stdout;
};

export const macCodingSessionDependencies: CodingSessionDependencies = {
  openWorkspace: async (workspacePath: string, signal?: AbortSignal) => {
    await execFileAsync("open", ["-a", "Visual Studio Code", workspacePath], {
      signal,
    });
  },
  readCheckpoint: async (workspacePath: string, signal?: AbortSignal) => {
    const checkpointPath = join(workspacePath, "docs", "checkpoint.md");
    return await readFile(checkpointPath, { encoding: "utf8", signal });
  },
  readGitStatus,
};
