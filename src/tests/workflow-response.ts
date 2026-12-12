import { test } from "node:test";
import assert from "node:assert/strict";
import { buildWorkflowResponse } from "../voice/workflowResponse.js";

const id = "12345678-1234-4234-8234-123456789abc";

test("workflow voice responses distinguish busy, unavailable, and uncertain execution", () => {
  assert.match(buildWorkflowResponse({ status: "busy" })!, /already running/);
  assert.match(buildWorkflowResponse({ status: "unavailable" })!, /Start the JARVIS web server/);
  assert.match(buildWorkflowResponse({ status: "unconfirmed" })!, /Check the workflow page before trying again/);
  assert.equal(buildWorkflowResponse({ status: "cancelled" }), undefined);
  assert.equal(buildWorkflowResponse({ status: "finished", run: { id, status: "cancelled" } }), undefined);
});

test("workflow voice response speaks only a completed briefing and handles missing result details", () => {
  assert.equal(buildWorkflowResponse({ status: "finished", run: {
    id, status: "completed", result: { status: "completed", steps: [], briefing: "Synthetic briefing." },
  } }), "The workspace-opening request was accepted, Sir. Synthetic briefing.");
  assert.match(buildWorkflowResponse({ status: "finished", run: { id, status: "running" } })!, /couldn't confirm/);
  assert.match(buildWorkflowResponse({ status: "finished", run: {
    id, status: "failed", message: "Synthetic manager explanation.",
  } })!, /Synthetic manager explanation/);
  assert.match(buildWorkflowResponse({ status: "finished", run: { id, status: "failed" } })!, /No briefing was produced/);
});

test("workflow voice response prioritizes the failed step and never speaks a failed run's briefing", () => {
  const response = buildWorkflowResponse({ status: "finished", run: {
    id, status: "failed", message: "Generic explanation", result: {
      status: "failed", briefing: "Do not speak this briefing", steps: [
        { step: "read_git_status", status: "failed", message: "Synthetic Git failure." },
      ],
    },
  } });
  assert.match(response!, /Synthetic Git failure/);
  assert.ok(!response!.includes("Do not speak"));
  assert.ok(!response!.includes("Generic explanation"));
});
