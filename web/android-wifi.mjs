// Drive the actual Android activity and Chrome. ADB transfers invitations, test passes
// and synchronization markers. Messages must use the selected HTTPS relay.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { createHash, X509Certificate } from "node:crypto";
import { networkInterfaces } from "node:os";
import { chromium, expect } from "@playwright/test";

const serial = process.env.ANDROID_SERIAL;
assert(/^emulator-\d+$/.test(serial ?? ""));
const hosted = process.env.CRYPCHAT_TEST_HOSTED === "1";
const pass = (role) =>
  readFileSync(
    new URL("../target/cf-keys/test" + role + "/relay.key", import.meta.url),
    "utf8",
  );
function configuration() {
  if (hosted) {
    const client = process.env.CRYPCHAT_SITE;
    assert(/^https:\/\/crypchat\.[a-z0-9-]+\.workers\.dev$/.test(client));
    for (const role of ["web", "android"])
      assert(pass(role).startsWith(client + " "));
    return { client, args: [], fingerprint: "System HTTPS" };
  }
  const ip = process.env.CRYPCHAT_LAN_IP;
  assert(
    Object.values(networkInterfaces())
      .flat()
      .some((n) => n.address === ip && !n.internal),
  );
  const origin =
    "https://" + ip + ":" + Number(process.env.CRYPCHAT_LAN_PORT || 8443);
  const client = process.env.CRYPCHAT_LOCAL_CLIENT || origin;
  assert(client === origin || /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(client));
  const cert = new X509Certificate(readFileSync(process.env.CRYPCHAT_LAN_CERT));
  assert(cert.checkIP(ip));
  const pin = createHash("sha256")
    .update(cert.publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
  return {
    client,
    args:
      client === origin ? ["--ignore-certificate-errors-spki-list=" + pin] : [],
    fingerprint: cert.fingerprint256.toLowerCase().replaceAll(":", ""),
  };
}
const { client, args, fingerprint } = configuration();
const adb = ["-s", serial];
const app = ["run-as", "chat.cryp.app"];
function write(name, data = "ok") {
  execFileSync(
    "adb",
    [
      ...adb,
      "shell",
      "-T",
      ...app,
      "sh",
      "-c",
      "'mkdir -p cache && cat > cache/wifi-upload && mv cache/wifi-upload cache/wifi-" +
        name +
        "'",
    ],
    { input: data, timeout: 5000 },
  );
}
let status;
async function wait(name) {
  for (let i = 0; i < 110; i++) {
    if (status) throw Error("Android test ended early: " + status);
    const text = execFileSync(
      "adb",
      [...adb, "exec-out", ...app, "cat", "cache/wifi-" + name],
      { encoding: "utf8", timeout: 4000 },
    );
    if (
      text === "ready" ||
      text.startsWith("{") ||
      (name === "group" && text.startsWith("group1."))
    )
      return text;
    await delay(180);
  }
  throw Error("Android did not confirm " + name);
}
const browser = await chromium.launch({
  channel: "chrome",
  args,
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  page.setDefaultTimeout(16000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", { value: undefined }),
  );
  await page.goto(client);
  await page.getByLabel("Your handle").fill("wifi_web");
  await page
    .getByLabel("Password", { exact: true })
    .fill("G!5e" + crypto.randomUUID());
  const pad = await page.getByLabel("Drawing pad").boundingBox();
  await page.mouse.move(pad.x + 15, pad.y + 15);
  await page.mouse.down();
  await page.mouse.move(pad.x + 90, pad.y + 50, { steps: 10 });
  await page.mouse.up();
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: undefined,
      configurable: true,
    });
  });
  const download = page.waitForEvent("download");
  await expect(page.getByText("Save private login key")).toHaveCount(0);
  await page.getByText("Create & continue").click();
  await expect(page.getByText("Account created")).toBeVisible();

  await page.getByText("Save private login key").click();
  const key = await (await download).path();
  await page.getByLabel("Login key file").setInputFiles(key);

  if (hosted) {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: /Private relay/ }).click();
    await page.getByLabel("Relay pass").fill(pass("web"));
    await page.getByText("Check access").click();
    await expect(page.getByText(/Access granted/)).toBeVisible();
    await page.getByLabel("Close settings").click();
    write("relayPass", pass("android"));
  }
  await page
    .getByText(hosted ? "Pair over the private relay" : "Pair over Wi-Fi", {
      exact: true,
    })
    .click();
  await page.getByRole("button", { name: "Copy Wi-Fi invitation" }).click();
  write("invite", await page.getByLabel("Copy Wi-Fi invitation").inputValue());
  const run = promisify(execFile)(
    "adb",
    [
      ...adb,
      "shell",
      "am",
      "instrument",
      "-w",
      "-e",
      "wifi",
      "true",
      "chat.cryp.app.test/chat.cryp.app.InteropRunner",
    ],
    { timeout: hosted ? 200000 : 110000 },
  ).then(
    ({ stdout }) => {
      status = /wifi=([\w-]+)/.exec(stdout)?.[1] ?? "no-result";
      if (hosted) console.log("Emulator result", status);
      return status;
    },
    () => (status = "instrumentation-timeout"),
  );
  const reply = JSON.parse(await wait("reply"));
  assert(reply.cert === fingerprint);
  await page.getByLabel("Their Wi-Fi invitation").fill(reply.code);
  await page.getByText("Check Wi-Fi invitation").click();
  await expect(page.locator(".contactName")).toContainText("@wifi_");
  await page.locator(".contactName").click();
  await page.getByText("View fingerprint").click();
  await expect(page.locator(".contactMenu code")).toHaveCount(2);
  const ids = (await page.locator(".contactMenu code").allTextContents()).map(
    (x) => x.replaceAll(" ", ""),
  );
  assert(ids[0] === reply.web && ids[1] === reply.phone);
  write("verified");
  await page.getByText("Fingerprints match").click();
  await page.keyboard.press("Escape");
  const field = page.getByLabel("Message", { exact: true });
  await field.fill("Chrome to Android");
  await field.press("Enter");
  await wait("removed");
  await expect(page.locator(".tick")).toHaveText("Delivered", {
    timeout: 12000,
  });
  write("view");
  await expect(page.locator(".tick")).toHaveText("Seen", { timeout: 12000 });
  console.log(
    "Chrome to Android saved, removed from server while hidden, then seen.",
  );
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  const deleted = page.waitForResponse(
    async (res) =>
      res.url() === client + "/v1/exchange" &&
      res.ok() &&
      (await res.json()).removed === true,
  );
  write("send");
  await deleted;
  await wait("delivered");
  await page.locator(".thread").first().click();
  await expect(page.getByRole("log")).toContainText("Android to Chrome");
  await wait("readyToType");
  await field.fill("Unsent browser draft");
  await wait("webTyping");
  await field.clear();
  const typing = page.getByRole("status", { name: "Contact is typing" });
  await expect(typing).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".bubble")).toHaveCount(2);
  await expect(page.getByRole("log")).not.toContainText("Unsent Android draft");
  write("phoneTyping");
  await expect(typing).toBeHidden({ timeout: 6500 });
  write("phoneStopped");
  await expect(page.locator(".waterFill")).toHaveText("👍", { timeout: 12000 });
  await wait("renamed");
  await expect(page.locator(".contactName")).toContainText("@renamed_user", {
    timeout: 10000,
  });
  if (process.env.CRYPCHAT_TEST_MANAGED === "1") {
    await page.locator(".contactName").click();
    await page.getByText("End chat", { exact: true }).click();
    const ended = page.waitForResponse(
      async (res) =>
        res.url() === client + "/v1/exchange" &&
        res.request().postDataJSON()?.op === "disconnect",
    );
    await page.getByText("Revoke this pairing", { exact: true }).click();
    const response = await ended;
    assert(response.ok() && (await response.json()).ready === false);
    await expect(page.getByText("Pair with someone")).toBeVisible();
    console.log("Direct pairing revoked on the updated relay.");
  }
  write("renameSeen");
  const chats = page.getByRole("button", { name: "Chats", exact: true });
  if (await chats.isVisible()) await chats.click();
  await page.getByRole("button", { name: "Groups", exact: true }).click();
  await page.getByRole("button", { name: "Join group", exact: true }).click();
  await page.getByLabel("Private group invitation").fill(await wait("group"));
  await page.getByText("Join private group").click();
  await expect(page.locator(".roomStatus")).toContainText(
    /Connected|Awaiting owner approval/,
    { timeout: 10000 },
  );
  const roomStatus = await page.locator(".roomStatus").innerText();
  if (process.env.CRYPCHAT_TEST_MANAGED === "1")
    assert(roomStatus.includes("Awaiting owner approval"));
  write(
    "request",
    roomStatus.includes("Awaiting") ? roomStatus.trim().slice(-16) : "legacy",
  );
  await expect(page.locator(".roomStatus")).toContainText("Connected", {
    timeout: hosted ? 26000 : 12000,
  });
  await page
    .getByLabel("Group message")
    .fill("Private group fixture https://example.org/review");
  await page.getByLabel("Group message").press("Enter");
  await expect(page.locator(".groupLine")).toHaveCount(1);
  await expect(
    page.getByText("Saved on this device · Waiting to send"),
  ).toBeHidden({ timeout: hosted ? 20000 : 10000 });
  write("groupSent");
  await expect(page.locator(".groupLine .waterFill")).toHaveText("🔥", {
    timeout: hosted ? 26000 : 14000,
  });
  write("reactionSeen");
  console.log("Android sent single-tap direct and group reactions to Chrome.");
  assert.equal(await run, "passed");
  console.log(
    "Android long press, secondary click, contact verification, live rename and backup restore passed.",
  );
  console.log("Two-way typing appeared and cleared without adding messages.");
  console.log(
    "Android to Chrome deleted on delivery, seen on open, encrypted receipts restored after lock.",
  );
} finally {
  await browser.close();
}
