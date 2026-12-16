import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";

export const loadWorkflowEnvironment = (
  load: typeof loadEnvFile = loadEnvFile,
): void => {
  try {
    load(fileURLToPath(new URL("../../.env", import.meta.url)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw new Error(
      "The workflow environment configuration could not be loaded.",
    );
  }
};
