import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkPCMStream } from "../audio/pcmStream.js";

async function* input(parts: Uint8Array[]) { yield* parts; }
async function collect(parts: Uint8Array[]) {
  const packets: Buffer[] = [];
  for await (const packet of chunkPCMStream(input(parts))) packets.push(packet);
  return packets;
}

test("PCM packets preserve bytes across arbitrary network boundaries and flush the remainder", async () => {
  const bytes = Buffer.from(Array.from({ length: 10000 }, (_, index) => index % 256));
  const packets = await collect([
    bytes.subarray(0, 1), bytes.subarray(1, 6001), bytes.subarray(6001, 6002), bytes.subarray(6002),
  ]);
  assert.deepEqual(packets.map(packet => packet.length), [4096, 4096, 1808]);
  assert.deepEqual(Buffer.concat(packets), bytes);
});

test("6000 PCM bytes produce one full packet and one partial packet", async () => {
  assert.deepEqual((await collect([Buffer.alloc(6000)])).map(packet => packet.length), [4096, 1904]);
});

test("empty inputs and exact packet multiples never emit empty packets", async () => {
  assert.deepEqual(await collect([]), []);
  assert.deepEqual(await collect([Buffer.alloc(0)]), []);
  assert.deepEqual((await collect([Buffer.alloc(8192)])).map(packet => packet.length), [4096, 4096]);
});

test("odd network boundaries are allowed but an incomplete final sample is rejected", async () => {
  assert.deepEqual(Buffer.concat(await collect([Uint8Array.of(1), Uint8Array.of(2)])), Buffer.from([1, 2]));
  for (const length of [1, 4097]) {
    await assert.rejects(collect([Buffer.alloc(length)]), {
      message: "PCM stream ended with an incomplete 16-bit sample.",
    });
  }
});

test("PCM iteration closes upstream when the consumer stops early", async () => {
  let closed = false;
  let extraRead = false;
  async function* source() {
    try {
      yield Buffer.alloc(8192);
      extraRead = true;
      yield Buffer.alloc(2);
    } finally { closed = true; }
  }
  for await (const packet of chunkPCMStream(source())) {
    assert.equal(packet.length, 4096);
    break;
  }
  assert.equal(closed, true);
  assert.equal(extraRead, false);
});

test("upstream failure propagates without flushing a partial packet", async () => {
  async function* source() {
    yield Buffer.alloc(2);
    throw new Error("Synthetic stream failure");
  }
  const packets: Buffer[] = [];
  await assert.rejects(async () => {
    for await (const packet of chunkPCMStream(source())) packets.push(packet);
  }, /Synthetic stream failure/);
  assert.deepEqual(packets, []);
});

test("pre-aborted PCM iteration never opens the input", async () => {
  const controller = new AbortController();
  controller.abort();
  let read = false;
  async function* source() { read = true; yield Buffer.alloc(2); }
  for await (const _packet of chunkPCMStream(source(), controller.signal)) assert.fail("Unexpected packet");
  assert.equal(read, false);
});

test("cancellation between buffered packets suppresses later output and closes the source", async () => {
  const controller = new AbortController();
  let closed = false;
  async function* source() {
    try { yield Buffer.alloc(8193); }
    finally { closed = true; }
  }
  const packets: Buffer[] = [];
  for await (const packet of chunkPCMStream(source(), controller.signal)) {
    packets.push(packet);
    controller.abort();
  }
  assert.equal(packets.length, 1);
  assert.equal(closed, true);
});

test("cancellation during the last input read suppresses incomplete-sample validation", async () => {
  const controller = new AbortController();
  async function* source() {
    yield Uint8Array.of(1);
    controller.abort();
  }
  const packets: Buffer[] = [];
  for await (const packet of chunkPCMStream(source(), controller.signal)) packets.push(packet);
  assert.deepEqual(packets, []);
});

test("cancellation after an exact packet closes input before requesting more data", async () => {
  const controller = new AbortController();
  let extraRead = false;
  let closed = false;
  async function* source() {
    try {
      yield Buffer.alloc(4096);
      extraRead = true;
      yield Buffer.alloc(2);
    } finally { closed = true; }
  }
  for await (const _packet of chunkPCMStream(source(), controller.signal)) controller.abort();
  assert.equal(extraRead, false);
  assert.equal(closed, true);
});
