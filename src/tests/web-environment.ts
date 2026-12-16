import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadWorkflowEnvironment } from "../web/environment.js";

test("workflow configuration targets the project-root file using a substituted loader", () => {
  const paths: unknown[] = [];
  loadWorkflowEnvironment(path => { paths.push(path); });
  assert.deepEqual(paths, [fileURLToPath(new URL("../../.env", import.meta.url))]);
});

test("a missing optional workflow environment file leaves launch-environment configuration available", () => {
  assert.doesNotThrow(() => loadWorkflowEnvironment(() => {
    throw Object.assign(new Error("Synthetic missing file"), { code: "ENOENT" });
  }));
});

test("workflow configuration errors are reported without the original diagnostic", () => {
  assert.throws(() => loadWorkflowEnvironment(() => {
    throw Object.assign(new Error("Synthetic private loader details"), { code: "EACCES" });
  }), error => error instanceof Error && error.message === "The workflow environment configuration could not be loaded." && error.cause === undefined);
});
