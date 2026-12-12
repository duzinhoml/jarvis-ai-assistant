import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";

function harness(options: { remoteOrigin?: string; throwsAt?: number; missingPidAt?: number; denied?: boolean } = {}) {
  class Child extends EventEmitter { constructor(public pid: number | undefined) { super(); } }
  const calls: { executable: string; args: string[]; options: { cwd: string; detached: boolean; stdio: string[] }; child: Child }[] = [];
  const groups = new Set<number>();
  const sent: { pid: number; signal: string | number }[] = [];
  const logs: string[] = [], errors: string[] = [], warnings: string[] = [], exits: number[] = [];
  const timers = new Map<number, { callback: () => void; milliseconds: number }>();
  let nextTimer = 0;
  class Process extends EventEmitter {
    argv = ["/synthetic/node", "/synthetic/launcher.ts", ...(options.remoteOrigin === undefined ? [] : [options.remoteOrigin])];
    execPath = "/synthetic/node";
    exitCode: number | undefined;
    kill(pid: number, signal: string | number) {
      assert.ok(pid < -1, "Only owned process groups may be targeted");
      assert.ok(calls.some(call => call.child.pid === -pid), "Never target an unrelated process");
      if (options.denied) throw Object.assign(new Error("Synthetic denied signal"), { code: "EPERM" });
      if (!groups.has(-pid)) throw Object.assign(new Error("Synthetic absent group"), { code: "ESRCH" });
      sent.push({ pid, signal });
      return true;
    }
    exit(code: number) { exits.push(code); }
  }
  const process = new Process();
  const source = new URL("../launcher.ts", import.meta.url);
  runInNewContext(transformSync(readFileSync(source, "utf8"), {
    loader: "ts", format: "cjs", target: "es2022",
    define: { "import.meta.url": JSON.stringify(source.href) },
  }).code, {
    URL, process,
    require(name: string) {
      if (name === "node:url") return { fileURLToPath };
      assert.equal(name, "node:child_process");
      return { spawn(executable: string, args: string[], spawnOptions: typeof calls[number]["options"]) {
        const index = calls.length;
        if (options.throwsAt === index) throw new Error("Synthetic spawn failure");
        const child = new Child(options.missingPidAt === index ? undefined : 50001 + index);
        if (child.pid) groups.add(child.pid);
        calls.push({ executable, args: Array.from(args), options: spawnOptions, child });
        return child;
      } };
    },
    console: { log: (value: string) => logs.push(value), error: (value: string) => errors.push(value), warn: (value: string) => warnings.push(value) },
    setTimeout(callback: () => void, milliseconds: number) {
      timers.set(++nextTimer, { callback, milliseconds }); return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  return {
    calls, groups, sent, logs, errors, warnings, exits, timers, process,
    message: (index: number, message: unknown) => calls[index]!.child.emit("message", message),
    close(index: number, retainGroup = false) {
      const child = calls[index]!.child;
      if (!retainGroup && child.pid) groups.delete(child.pid);
      child.emit("close", 0, null);
    },
    fire(milliseconds: number) {
      const entry = [...timers].find(([, timer]) => timer.milliseconds === milliseconds);
      assert.ok(entry, `Expected an active ${milliseconds} ms timer`);
      timers.delete(entry[0]); entry[1].callback();
    },
  };
}

test("launcher starts only its workflow child first with anchored cwd and separate process group", () => {
  const origin = "https://synthetic.example.ts.net";
  const h = harness({ remoteOrigin: origin });
  assert.equal(h.calls.length, 1);
  const call = h.calls[0]!;
  assert.equal(call.executable, "/synthetic/node");
  assert.deepEqual(call.args, ["--import", "tsx", fileURLToPath(new URL("../web/main.ts", import.meta.url)), origin]);
  assert.equal(call.options.cwd, fileURLToPath(new URL("../../", import.meta.url)));
  assert.equal(call.options.detached, true);
  assert.deepEqual(Array.from(call.options.stdio), ["ignore", "inherit", "inherit", "ipc"]);
  assert.equal(h.sent.length, 0);
});

test("launcher forwards an explicitly empty origin so child validation can reject it", () => {
  const h = harness({ remoteOrigin: "" });
  assert.equal(h.calls[0]!.args.length, 4);
  assert.equal(h.calls[0]!.args[3], "");
});

test("only workflow readiness starts voice, and initialization cancels the remaining startup timer", () => {
  const h = harness();
  for (const value of [null, "workflow-ready", {}, { type: "voice-initialized" }]) h.message(0, value);
  assert.equal(h.calls.length, 1);
  h.message(0, { type: "workflow-ready" });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1]!.args[2], fileURLToPath(new URL("../main.ts", import.meta.url)));
  assert.equal([...h.timers.values()].some(timer => timer.milliseconds === 10000), false);
  h.message(0, { type: "workflow-ready" });
  assert.equal(h.calls.length, 2);
  h.message(1, { type: "workflow-ready" });
  assert.equal(h.timers.size, 1);
  h.message(1, { type: "voice-initialized" });
  h.message(1, { type: "voice-initialized" });
  assert.equal(h.timers.size, 0);
  assert.equal(h.logs.filter(message => message.includes("Voice controller initialized")).length, 1);
});

test("Ctrl+C gracefully signals both owned groups and waits for both close events", () => {
  const h = harness(); h.message(0, { type: "workflow-ready" });
  h.message(1, { type: "voice-initialized" });
  h.process.emit("SIGINT"); h.process.emit("SIGTERM");
  assert.deepEqual(h.sent.filter(call => call.signal !== 0), [
    { pid: -50001, signal: "SIGTERM" }, { pid: -50002, signal: "SIGTERM" },
  ]);
  h.close(0);
  assert.ok(!h.logs.includes("[launcher] JARVIS stopped."));
  h.close(1);
  assert.equal(h.logs.filter(value => value === "[launcher] JARVIS stopped.").length, 1);
  assert.equal(h.process.exitCode, undefined);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.exits, []);
});

test("shutdown before workflow readiness prevents a late message from launching voice", () => {
  const h = harness(); h.process.emit("SIGTERM");
  h.message(0, { type: "workflow-ready" });
  assert.equal(h.calls.length, 1);
  h.close(0);
  assert.equal(h.timers.size, 0);
});

test("either service exiting unexpectedly stops its sibling and marks failure", () => {
  for (const index of [0, 1]) {
    const h = harness(); h.message(0, { type: "workflow-ready" });
    h.close(index);
    assert.equal(h.process.exitCode, 1);
    assert.ok(h.sent.some(call => call.pid === -(50001 + (1 - index)) && call.signal === "SIGTERM"));
    h.close(1 - index);
    assert.equal(h.timers.size, 0);
  }
});

test("workflow and voice startup deadlines trigger cleanup rather than partial operation", () => {
  for (const service of ["workflow", "voice"]) {
    const h = harness();
    if (service === "voice") h.message(0, { type: "workflow-ready" });
    h.fire(service === "workflow" ? 10000 : 30000);
    assert.equal(h.process.exitCode, 1);
    assert.ok(h.errors.some(value => value.includes("timed out")));
    assert.equal(h.calls.length, service === "workflow" ? 1 : 2);
    for (let i = 0; i < h.calls.length; i++) h.close(i);
    assert.equal(h.timers.size, 0);
  }
});

test("spawn throws or PID-less errors cannot leave startup waiting indefinitely", () => {
  for (const index of [0, 1]) {
    const h = harness({ throwsAt: index });
    if (index === 1) { h.message(0, { type: "workflow-ready" }); h.close(0); }
    assert.equal(h.process.exitCode, 1);
    assert.equal(h.timers.size, 0);
  }
  const h = harness({ missingPidAt: 0 });
  h.calls[0]!.child.emit("error", new Error("Synthetic spawn failure"));
  assert.equal(h.process.exitCode, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.sent.length, 0);
});

test("an owned group surviving its leader is force-signalled before shutdown can finish", () => {
  const h = harness(); h.message(0, { type: "workflow-ready" });
  h.process.emit("SIGINT"); h.close(0); h.close(1, true);
  assert.ok(!h.logs.includes("[launcher] JARVIS stopped."));
  h.fire(8000);
  assert.ok(h.sent.some(call => call.pid === -50002 && call.signal === "SIGKILL"));
  assert.equal(h.process.exitCode, 1);
  h.groups.delete(50002);
  h.fire(2000);
  assert.ok(h.logs.includes("[launcher] JARVIS stopped."));
  assert.deepEqual(h.exits, []);
});

test("unconfirmed cleanup exits with failure without claiming all processes stopped", () => {
  const h = harness(); h.process.emit("SIGINT");
  h.fire(8000); h.fire(2000);
  assert.deepEqual(h.exits, [1]);
  assert.ok(!h.logs.includes("[launcher] JARVIS stopped."));
  assert.ok(h.errors.some(value => value.includes("Cleanup could not be confirmed")));
});

test("unexpected signalling permission errors are failures rather than proof a group exited", () => {
  const h = harness({ denied: true }); h.process.emit("SIGINT");
  h.close(0, true);
  assert.equal(h.process.exitCode, 1);
  assert.ok(!h.logs.includes("[launcher] JARVIS stopped."));
  h.fire(8000); h.fire(2000);
  assert.deepEqual(h.exits, [1]);
});
