import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const remoteOrigin = process.argv[2];

type ServiceName = "workflow" | "voice";

const children = new Map<ServiceName, ChildProcess>();
const exitedChildren = new Set<ServiceName>();

let shuttingDown: boolean = false;
let shutdownFinished: boolean = false;
let startupTimer: ReturnType<typeof setTimeout> | undefined = undefined;
let shutdownTimer: ReturnType<typeof setTimeout> | undefined = undefined;

let voiceInitialized: boolean = false;

const signalChildren = (signal: "SIGTERM" | "SIGKILL"): void => {
  for (const [name, child] of children) {
    if (!child.pid || child.pid <= 1) continue;

    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") continue;

      process.exitCode = 1;
      console.error(`[launcher] Could not signal the ${name} process group.`);
    }
  }
};

const hasOwnedGroups = (): boolean => {
  for (const child of children.values()) {
    if (!child.pid || child.pid <= 1) continue;

    try {
      process.kill(-child.pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") continue;
      return true;
    }
  }

  return false;
};

const finishShutdown = (): void => {
  if (!shuttingDown || shutdownFinished) return;
  for (const child of children.keys()) {
    if (!exitedChildren.has(child)) return;
  }
  if (hasOwnedGroups()) return;

  shutdownFinished = true;
  clearTimeout(startupTimer);
  clearTimeout(shutdownTimer);
  startupTimer = undefined;
  shutdownTimer = undefined;

  console.log("[launcher] JARVIS stopped.");
};

const shutdown = (failed: boolean = false): void => {
  if (failed) process.exitCode = 1;
  if (shuttingDown) return;

  shuttingDown = true;
  clearTimeout(startupTimer);
  startupTimer = undefined;

  console.log("[launcher] Stopping JARVIS...");

  signalChildren("SIGTERM");
  shutdownTimer = setTimeout(() => {
    process.exitCode = 1;
    console.warn(
      "[launcher] Shutdown grace period expired. Forcing owned process groups to stop.",
    );
    signalChildren("SIGKILL");
    finishShutdown();

    if (shutdownFinished) return;
    shutdownTimer = setTimeout(() => {
      finishShutdown();

      if (!shutdownFinished) {
        console.error(
          "[launcher] Cleanup could not be confirmed. Exiting with an error.",
        );

        process.exit(1);
      }
    }, 2000);
  }, 8000);

  finishShutdown();
};

process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

const startService = (
  name: ServiceName,
  entryFile: string,
  extraArgs: string[] = [],
): ChildProcess | undefined => {
  if (shuttingDown || children.has(name)) return undefined;

  try {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", entryFile, ...extraArgs],
      {
        cwd: projectRoot,
        detached: true,
        stdio: ["ignore", "inherit", "inherit", "ipc"],
      },
    );

    children.set(name, child);

    child.once("error", () => {
      if (!child.pid) exitedChildren.add(name);

      console.error(
        `[launcher] The ${name} service could not start or continue.`,
      );

      shutdown(true);
    });

    child.once("close", () => {
      exitedChildren.add(name);

      console.log(`[launcher] ${name} service closed.`);

      if (!shuttingDown) {
        console.error(`[launcher] The ${name} service stopped unexpectedly.`);
        shutdown(true);
      }

      finishShutdown();
    });

    return child;
  } catch (error) {
    console.error(
      `[launcher] The ${name} service could not start or continue.`,
    );

    shutdown(true);
    return undefined;
  }
};

const startVoice = (): void => {
  if (shuttingDown || children.has("voice")) return;
  clearTimeout(startupTimer);

  console.log("[launcher] Starting voice...");

  startupTimer = setTimeout(() => {
    console.error("[launcher] Voice initialization timed out.");
    shutdown(true);
  }, 30_000);

  const child = startService(
    "voice",
    fileURLToPath(new URL("./main.ts", import.meta.url)),
  );
  if (!child) return;

  child.on("message", (message: unknown) => {
    if (
      !shuttingDown &&
      !voiceInitialized &&
      typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === "voice-initialized"
    ) {
      voiceInitialized = true;
      clearTimeout(startupTimer);
      startupTimer = undefined;
      console.log(
        "[launcher] Voice controller initialized. Microphone startup may still be in progress.",
      );
    }
  });
};

console.log("[launcher] Starting workflow service...");
startupTimer = setTimeout(() => {
  console.error("[launcher] Workflow service startup timed out.");
  shutdown(true);
}, 10_000);

const workflowChild = startService(
  "workflow",
  fileURLToPath(new URL("./web/main.ts", import.meta.url)),
  remoteOrigin === undefined ? [] : [remoteOrigin],
);

if (workflowChild) {
  workflowChild.on("message", (message: unknown) => {
    if (
      !shuttingDown &&
      !children.has("voice") &&
      typeof message === "object" &&
      message !== null &&
      "type" in message &&
      message.type === "workflow-ready"
    ) {
      console.log("[launcher] Workflow service ready.");
      startVoice();
    }
  });
}
