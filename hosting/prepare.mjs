// Build a new, isolated upload directory. This command never deploys or loads secrets.
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  copyFileSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const { CRYPCHAT_SITE: site } = process.env;
if (
  !/^https:\/\/crypchat\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(
    site,
  )
)
  throw Error("Set CRYPCHAT_SITE from the free testing environment.");
const dist = root + "web/dist/";
const assets = readdirSync(dist + "assets");
if (
  !assets.some((name) => name.endsWith(".wasm")) ||
  lstatSync(dist + "assets").isSymbolicLink()
)
  throw Error("Build web assets first.");
mkdirSync(root + "target", { recursive: true });
const out = mkdtempSync(root + "target/hosted-");
mkdirSync(out + "/public/assets", { recursive: true });
for (const name of [
  "index.html",
  "privacy.txt",
  ...assets.map((file) => "assets/" + file),
]) {
  if (
    !/^(index\.html|privacy\.txt|assets\/[\w.-]+\.(js|css|wasm))$/.test(name) ||
    !lstatSync(dist + name).isFile()
  )
    throw Error("Unexpected file in web build");
  copyFileSync(dist + name, out + "/public/" + name);
}
copyFileSync(root + "hosting/_headers", out + "/public/_headers");
copyFileSync(root + "hosting/worker.mjs", out + "/worker.mjs");
copyFileSync(root + "hosting/relay.mjs", out + "/relay.mjs");
const config = {
  name: "crypchat",
  main: "worker.mjs",
  compatibility_date: "2026-05-01",
  workers_dev: true,
  preview_urls: false,
  observability: { enabled: false },
  assets: { directory: "./public", run_worker_first: ["/v1/*"] },
  vars: { SITE: site },
  ratelimits: [
    {
      name: "IP_LIMIT",
      namespace_id: "1001",
      simple: { limit: 240, period: 10 },
    },
    {
      name: "DEVICE_LIMIT",
      namespace_id: "1002",
      simple: { limit: 90, period: 10 },
    },
  ],
  durable_objects: { bindings: [{ name: "RELAY", class_name: "Inbox" }] },
  migrations: [{ tag: "v1", new_sqlite_classes: ["Inbox"] }],
};
writeFileSync(out + "/wrangler.json", JSON.stringify(config, null, 2) + "\n");
console.log(out.slice(root.length));
