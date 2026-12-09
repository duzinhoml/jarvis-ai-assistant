import { fileURLToPath } from "node:url";
import { type CodingSessionConfig } from "./types.js";

export const codingSessionConfig: CodingSessionConfig = {
  workspacePath: fileURLToPath(new URL("../../", import.meta.url)),
};
