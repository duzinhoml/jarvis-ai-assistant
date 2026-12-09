import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { promisify } from "node:util";
import { join } from "node:path";
import { transformSync } from "esbuild";
import type { CodingSessionDependencies } from "../workflows/types.js";

function adapterHarness(failure?: Error) {
  const opened: { executable: string; args: string[]; signal?: AbortSignal }[] = [];
  const reads: { path: string; options: { encoding: string; signal?: AbortSignal } }[] = [];
  const moduleObject = { exports: {} };
  const imports: Record<string, unknown> = {
    "node:util": { promisify },
    "node:path": { join },
    "node:child_process": {
      execFile: (executable: string, args: string[], options: { signal?: AbortSignal },
        callback: (error: Error | null, stdout?: string) => void) => {
        opened.push({ executable, args, ...options });
        callback(failure ?? null, "");
      },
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
  const { macCodingSessionDependencies: dependencies } = moduleObject.exports as {
    macCodingSessionDependencies: CodingSessionDependencies;
  };
  return { dependencies, opened, reads };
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
