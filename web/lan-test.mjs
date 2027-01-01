// Run from the preview host with its independently verified temporary certificate.
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { request } from "node:https";
import { networkInterfaces } from "node:os";
import { chromium, expect } from "@playwright/test";

const ip = process.env.CRYPCHAT_LAN_IP;
assert(
  Object.values(networkInterfaces())
    .flat()
    .some((n) => n.address === ip && !n.internal),
);
const origin =
  "https://" + ip + ":" + Number(process.env.CRYPCHAT_LAN_PORT || 8443);
const ca = readFileSync(process.env.CRYPCHAT_LAN_CERT);
const cert = new X509Certificate(ca);
assert(cert.checkIP(ip));
const hash = (value, format = "hex") =>
  createHash("sha256").update(value).digest(format);
const spki = hash(
  cert.publicKey.export({ type: "spki", format: "der" }),
  "base64",
);
const token = () => randomBytes(32).toString("hex");
const a = token(),
  b = token();
async function query(
  key,
  body,
  expected = 200,
  path = "/v1/exchange",
  method = "POST",
  source = origin,
) {
  return new Promise((resolve, reject) => {
    const req = request(
      origin + path,
      {
        method,
        ca,
        timeout: 5000,
        headers: {
          "Content-Type": "application/json",
          Origin: source,
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
      },
      (res) => {
        let all = "";
        res.on("data", (d) => (all += d));
        res.on("end", () => {
          try {
            assert.equal(res.statusCode, expected);
            resolve(JSON.parse(all));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(Error("Timeout")));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}
for (const path of ["/health", "/ready"]) {
  await query(a, null, 200, path, "GET");
  await query("", null, 401, path, "GET");
  await query(a, {}, 405, path);
}
const next = { op: "next" };
await query("", next, 401);
await query(a, next, 401);
await query(a, next, 403, "/v1/exchange", "POST", "https://invalid.example");
await query(a, { ...next, owner: hash(b) }, 400);
await query(a, { op: "send", packet: "unprotected" }, 400);
await query(a, { op: "send", packet: "x".repeat(34000) }, 413);
await query(a, { op: "open", peer: hash(b) });
const send = {
  op: "send",
  packet: "ccp1." + randomBytes(128).toString("base64url"),
};
await query(a, send, 403);
await query(b, { op: "open", peer: hash(a) });
await query(a, send);
assert(!(await query(a, next)).packet);
const first = await query(b, next);
assert(first.packet === send.packet);
const ack = { op: "ack", id: first.id };
await query(a, ack);
assert((await query(b, next)).packet === send.packet);
assert((await query(b, ack)).removed === true);
await query(b, ack);
await query(a, send);
assert(!(await query(b, next)).packet);
console.log("Passed access, input, ownership, ACK deletion and retry checks.");

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--ignore-certificate-errors-spki-list=" + spki],
});
try {
  const clients = [];
  for (const handle of ["island_one", "island_two"]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", { value: undefined }),
    );
    await page.goto(origin);
    await page.getByLabel("Your handle").fill(handle);
    await page.getByLabel("Password", { exact: true }).fill("Ad!7" + token());
    const pad = await page.getByLabel("Drawing pad").boundingBox();
    await page.mouse.move(pad.x + 15, pad.y + 15);
    await page.mouse.down();
    await page.mouse.move(pad.x + 90, pad.y + 65, { steps: 10 });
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

    await page.getByText("Pair over Wi-Fi", { exact: true }).click();
    await page.getByRole("button", { name: "Copy Wi-Fi invitation" }).click();
    clients.push({
      page,
      code: await page.getByLabel("Copy Wi-Fi invitation").inputValue(),
    });
  }
  for (const [i, { page }] of clients.entries()) {
    await page.getByLabel("Their Wi-Fi invitation").fill(clients[1 - i].code);
    await page.getByText("Check Wi-Fi invitation").click();
    await expect(page.locator(".contactName")).toContainText("@island_");
  }
  const [{ page: from }, { page: to }] = clients;
  const field = from.getByLabel("Message", { exact: true });
  await to.setViewportSize({ width: 390, height: 800 });
  await to.getByRole("button", { name: "Chats", exact: true }).click();
  await field.fill("Wi-Fi fixture");
  // Fail only the first encrypted send in this disposable browser.
  let firstPacket;
  let identical = false;
  await from.route("**/v1/exchange", async (route) => {
    const body = route.request().postDataJSON();
    if (body.op === "send") {
      if (!firstPacket) {
        firstPacket = body.packet;
        return route.abort("failed");
      }
      if (body.packet === firstPacket) identical = true;
    }
    return route.continue();
  });
  const removed = to.waitForResponse(
    async (res) =>
      res.url() === origin + "/v1/exchange" &&
      res.ok() &&
      (await res.json()).removed === true,
  );
  await field.press("Enter");
  await expect(from.locator(".bubble")).toHaveText("Wi-Fi fixture");
  await expect(from.getByRole("status")).toContainText("Retrying in");
  await from.getByRole("button", { name: "Retry now" }).click();
  await removed;
  assert(identical);
  await expect(from.locator(".tick")).toHaveText("Delivered", {
    timeout: 10000,
  });
  await to.bringToFront();
  await to.locator(".thread").first().click();
  await expect(to.getByRole("log")).toContainText("Wi-Fi fixture");
  await expect(from.locator(".tick")).toHaveText("Seen", { timeout: 10000 });
  // Simulate a failed local commit after decryption in this disposable browser only.
  await to.evaluate(() => {
    IDBObjectStore.prototype.put = function () {
      this.transaction.abort();
      throw new DOMException("Test quota", "QuotaExceededError");
    };
  });
  let acknowledged = false;
  to.on("request", (req) => {
    if (
      req.url() === origin + "/v1/exchange" &&
      req.postDataJSON()?.op === "ack"
    )
      acknowledged = true;
  });
  await field.fill("Storage failure fixture");
  await field.press("Enter");
  await expect(to.getByRole("alert")).toContainText("Delivery paused");
  await expect(from.locator(".tick").last()).toHaveAttribute(
    "aria-label",
    "Awaiting delivery",
  );
  assert.equal(acknowledged, false);
  console.log(
    "Two profiles verified optimistic send, countdown, identical retry, deletion before read, delivered, seen and no ACK after failed storage.",
  );
} finally {
  await browser.close();
}
