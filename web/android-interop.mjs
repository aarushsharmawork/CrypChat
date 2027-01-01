import { execFileSync, execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { strict as assert } from "node:assert";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import init, { Device } from "./src/generated/crypchat_core.js";

const serial = process.env.ANDROID_SERIAL;
if (!/^emulator-[0-9]+$/.test(serial ?? ""))
  throw Error("Set ANDROID_SERIAL to a disposable emulator.");
const adb = ["-s", serial];
const app = ["run-as", "chat.cryp.app"];
function write(name, value) {
  execFileSync(
    "adb",
    [
      ...adb,
      "shell",
      "-T",
      ...app,
      "sh",
      "-c",
      "'mkdir -p cache && cat > cache/interop-tmp && mv cache/interop-tmp cache/interop-" +
        name +
        "'",
    ],
    { input: value, timeout: 5000 },
  );
}

await init({
  module_or_path: await readFile(
    new URL("./src/generated/crypchat_core_bg.wasm", import.meta.url),
  ),
});
const device = new Device();
const wasm = (op, value) => JSON.parse(device.request(op, value, Date.now()));
assert.ok(
  wasm(
    "create_account",
    JSON.stringify({
      handle: "web_test",
      drawing: [
        [
          [0, 0, 0],
          [35, 42, 10],
          [60, 80, 22],
        ],
      ],
      password: "X!e2" + crypto.randomUUID(),
    }),
  ).blob,
);
const identity = wasm("create", "Browser fixture");
write("in", identity.invitation);
const run = promisify(execFile)(
  "adb",
  [
    ...adb,
    "shell",
    "am",
    "instrument",
    "-w",
    "chat.cryp.app.test/chat.cryp.app.InteropRunner",
  ],
  { timeout: 45000 },
);
let output;
for (let i = 0; i < 60 && !output; i++) {
  await delay(250);
  const text = execFileSync(
    "adb",
    [...adb, "exec-out", ...app, "cat", "cache/interop-out"],
    { encoding: "utf8", timeout: 5000 },
  );
  if (text.startsWith("{") && text.endsWith("}")) output = JSON.parse(text);
}
if (output) {
  assert.equal(output.peer, identity.fingerprint);
  assert.equal(
    wasm("connect", output.invitation).fingerprint,
    output.fingerprint,
  );
  const result = wasm(
    "ingest",
    JSON.stringify({ packet: output.packet, contact: "" }),
  );
  assert.equal(result.messages[0].text, "Hello from Android");
  const receipt = wasm(
    "post",
    JSON.stringify({
      contact: "",
      event: { op: "receipt", id: result.messages[0].id, status: "seen" },
    }),
  ).packet;
  write(
    "reply",
    JSON.stringify({
      receipt,
      reply: wasm(
        "post",
        JSON.stringify({
          contact: "",
          event: {
            op: "write",
            text: "Hello from WebAssembly",
            quote: result.messages[0].id,
          },
        }),
      ).packet,
    }),
  );
}
const { stdout } = await run;
assert.match(stdout, /exchange=passed/);
assert.ok(output);
console.log(
  "Android JNI → WASM → Android JNI passed, including seen receipts, encrypted history recovery, wrong password and replay rejection.",
);
