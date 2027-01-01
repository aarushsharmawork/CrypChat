import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { strict as assert } from "node:assert";
import init, { Device } from "./src/generated/crypchat_core.js";

const modulePath = new URL(
  "./src/generated/crypchat_core_bg.wasm",
  import.meta.url,
);
await init({ module_or_path: await readFile(modulePath) });
const peer = spawn(
  "cargo",
  ["run", "--locked", "--quiet", "--example", "interop"],
  { stdio: ["pipe", "pipe", "inherit"] },
);
const lines = createInterface({ input: peer.stdout })[Symbol.asyncIterator]();
async function native(action, value) {
  peer.stdin.write(JSON.stringify([action, value]) + "\n");
  return JSON.parse((await lines.next()).value);
}
try {
  const instance = new Device();
  const wasm = (action, value) =>
    JSON.parse(instance.request(action, value, Date.now()));
  const alice = await native("create", "first device");
  const bob = wasm("create", "second device");
  assert.equal(
    wasm("connect", alice.invitation).fingerprint,
    alice.fingerprint,
  );
  assert.equal(
    (await native("connect", bob.invitation)).fingerprint,
    bob.fingerprint,
  );
  const { packet } = wasm("send", "From the web");
  assert.equal((await native("receive", packet)).text, "From the web");
  const reply = await native("send", "From native Rust");
  assert.equal(wasm("receive", reply.packet).text, "From native Rust");
  assert.ok(wasm("receive", reply.packet).error);
  console.log(
    "WebAssembly → native → WebAssembly passed, including replay rejection.",
  );
} finally {
  peer.stdin.end();
  peer.kill();
}
