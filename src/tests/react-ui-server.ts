import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { RequestListener } from "node:http";
import { createWorkflowServer } from "../web/server.js";

test("React assets use fixed paths and retain host restrictions and no-store headers", async () => {
  const server = createWorkflowServer(
    {} as Parameters<typeof createWorkflowServer>[0],
    "http://127.0.0.1:3210",
  );
  const listener = server.listeners("request")[0] as RequestListener;
  async function request(url: string, host = "127.0.0.1:3210") {
    const req = Object.assign(new EventEmitter(), {
      method: "GET",
      url,
      headers: { host },
    });
    const res = {
      statusCode: 0,
      bytes: Buffer.alloc(0),
      headers: {} as Record<string, string>,
      setHeader(key: string, value: string) {
        this.headers[key.toLowerCase()] = value;
      },
      end(value: string | Buffer) {
        this.bytes = Buffer.from(value);
      },
    };
    await listener(req as never, res as never);
    return res;
  }
  for (const [path, type, filename] of [
    ["/ui/app.js", "text/javascript; charset=utf-8", "app.js"],
    ["/ui/app.css", "text/css; charset=utf-8", "app.css"],
  ]) {
    const res = await request(path!);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["content-type"], type);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.deepEqual(
      res.bytes,
      readFileSync(new URL(`../../dist/browser/${filename}`, import.meta.url)),
    );
    assert.equal((await request(path!, "evil.example")).statusCode, 403);
  }
  assert.equal((await request("/ui/../../package.json")).statusCode, 404);
  const html = await request("/");
  assert.match(html.bytes.toString(), /type="module" src="\/ui\/app.js"/);
  assert.doesNotMatch(html.bytes.toString(), /src="\/client.js"/);
  assert.equal((await request("/legacy")).statusCode, 200);
});
