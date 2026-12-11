import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { join } from "node:path";
import { transformSync } from "esbuild";
import type { CodingSessionDependencies } from "../workflows/types.js";

function adapterHarness(failure?: Error, stdout = "") {
  const opened: { executable: string; args: string[]; signal?: AbortSignal;
    cwd?: string; encoding?: string; timeout?: number; maxBuffer?: number; shell?: boolean }[] = [];
  const reads: { path: string; options: { encoding: string; signal?: AbortSignal } }[] = [];
  const moduleObject = { exports: {} };
  const imports: Record<string, unknown> = {
    "node:util": { promisify: () => async (executable: string, args: string[], options: object) => {
      opened.push({ executable, args, ...options });
      if (failure) throw failure;
      return { stdout, stderr: "" };
    } },
    "node:path": { join },
    "node:child_process": {
      execFile: () => { throw new Error("The process runner must be substituted by the test"); },
    },
    "node:fs/promises": { readFile: async (path: string, options: { encoding: string; signal?: AbortSignal }) => {
      reads.push({ path, options });
      if (failure) throw failure;
      return "Synthetic checkpoint text";
    } },
  };
  const source = readFileSync(new URL("../workflows/macDependencies.ts", import.meta.url), "utf8");
  runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
    module: moduleObject, exports: moduleObject.exports,
    require: (name: string) => {
      if (!(name in imports)) throw new Error(`Unexpected test import: ${name}`);
      return imports[name];
    },
  });
  const { macCodingSessionDependencies: dependencies, readGitStatus } = moduleObject.exports as {
    macCodingSessionDependencies: CodingSessionDependencies;
    readGitStatus: typeof import("../workflows/macDependencies.js").readGitStatus;
  };
  return { dependencies, readGitStatus, opened, reads };
}

test("Mac adapter passes workspace as a single argument and reads only the fixed checkpoint", async () => {
  const harness = adapterHarness();
  const controller = new AbortController();
  const workspace = "/synthetic/My Project $(not-a-command)";
  await harness.dependencies.openWorkspace(workspace, controller.signal);
  const content = await harness.dependencies.readCheckpoint(workspace, controller.signal);
  assert.equal(harness.opened.length, 1);
  assert.equal(harness.opened[0]?.executable, "open");
  assert.deepEqual(Array.from(harness.opened[0]!.args), ["-a", "Visual Studio Code", workspace]);
  assert.equal(harness.opened[0]?.signal, controller.signal);
  assert.equal(harness.reads.length, 1);
  assert.equal(harness.reads[0]?.path, join(workspace, "docs", "checkpoint.md"));
  assert.equal(harness.reads[0]?.options.encoding, "utf8");
  assert.equal(harness.reads[0]?.options.signal, controller.signal);
  assert.equal(content, "Synthetic checkpoint text");
});

test("Mac adapter propagates operation failures for the runner to classify", async () => {
  const failure = new Error("Synthetic adapter failure");
  const harness = adapterHarness(failure);
  await assert.rejects(harness.dependencies.openWorkspace("/synthetic/project"), error => error === failure);
  await assert.rejects(harness.dependencies.readCheckpoint("/synthetic/project"), error => error === failure);
});

test("Git adapter uses fixed read-only arguments, bounded output/time, and the request signal", async () => {
  const output = "# branch.head main\0? synthetic.ts\0";
  const h = adapterHarness(undefined, output);
  assert.equal(h.opened.length, 0, "Importing the adapter must not execute a process");
  const controller = new AbortController();
  const workspace = "/synthetic/Project with spaces $(not-a-command)";
  assert.equal(await h.readGitStatus(workspace, controller.signal), output);
  assert.equal(h.opened.length, 1);
  const call = h.opened[0]!;
  assert.equal(call.executable, "git");
  assert.deepEqual(Array.from(call.args), ["--no-optional-locks", "status", "--porcelain=v2",
    "--branch", "-z", "--untracked-files=all"]);
  assert.equal(call.cwd, workspace);
  assert.equal(call.signal, controller.signal);
  assert.equal(call.encoding, "utf8");
  assert.equal(call.timeout, 5000);
  assert.equal(call.maxBuffer, 1024 * 1024);
  assert.equal(call.shell, undefined);
  assert.equal(h.reads.length, 0);
});

test("Git adapter propagates process errors instead of replacing them with clean status", async () => {
  for (const code of ["ENOENT", "ABORT_ERR", "ERR_CHILD_PROCESS_STDIO_MAXBUFFER", "ETIMEDOUT"]) {
    const failure = Object.assign(new Error("Synthetic process failure"), { code });
    const h = adapterHarness(failure);
    await assert.rejects(h.readGitStatus("/synthetic/project"), error => error === failure);
  }
});
