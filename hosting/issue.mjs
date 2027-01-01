// Create an operator handoff away from source and static assets. Never log the device key.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const site = process.env.CRYPCHAT_SITE;
if (
  !/^https:\/\/crypchat\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(
    site,
  )
)
  throw Error("Set CRYPCHAT_SITE to the approved free site.");
const target = fileURLToPath(new URL("../target/", import.meta.url));
mkdirSync(target, { recursive: true });
const dir = mkdtempSync(target + "device-");
const key = randomBytes(32).toString("hex");
const write = (name, value) =>
  writeFileSync(dir + "/" + name, value, { flag: "wx", mode: 0o600 });
write("relay.key", site + " " + key);
write("device.sha256", createHash("sha256").update(key).digest("hex"));
console.log("Created private handoff in target/" + dir.slice(target.length));
