import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type CodingSessionDependencies } from "./types.js";

const execFileAsync = promisify(execFile);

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
};
