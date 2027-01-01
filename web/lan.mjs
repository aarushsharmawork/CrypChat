// Local test hosting only. The queue and assets share one LAN HTTPS origin.
import { gateway } from "./gateway.mjs";
import { createServer } from "node:https";
import { networkInterfaces } from "node:os";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { BlockList } from "node:net";

const ip = process.env.CRYPCHAT_LAN_IP;
const port = Number(process.env.CRYPCHAT_LAN_PORT || 8443);
const iface = Object.values(networkInterfaces())
  .flat()
  .find((n) => n?.family === "IPv4" && !n.internal && n.address === ip);
if (
  !iface ||
  !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) ||
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535
)
  throw Error(
    "Set CRYPCHAT_LAN_IP to this computer’s private Wi-Fi IPv4 address and choose a port between 1024 and 65535.",
  );
const prefix = Number(iface.cidr?.split("/")[1]);
if (!Number.isInteger(prefix) || prefix < 8 || prefix > 30)
  throw Error("Check the selected Wi-Fi subnet.");
const local = new BlockList();
local.addSubnet(ip, prefix);
const key = execFileSync("openssl", [
  "genpkey",
  "-algorithm",
  "EC",
  "-pkeyopt",
  "ec_paramgen_curve:P-256",
]);
const cert = execFileSync(
  "openssl",
  [
    "req",
    "-new",
    "-x509",
    "-key",
    "/dev/stdin",
    "-days",
    "2",
    "-subj",
    "/CN=CrypChat Local",
    "-addext",
    "subjectAltName=IP:" + ip,
    "-addext",
    "basicConstraints=critical,CA:FALSE",
    "-addext",
    "extendedKeyUsage=serverAuth",
  ],
  { input: key },
);
const root = new URL("./dist/", import.meta.url);
const files = new Map();
const types = {
  html: "text/html; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
};
function asset(path) {
  files.set(path === "index.html" ? "/" : "/" + path, {
    type: types[path.split(".").pop()],
    body: readFileSync(new URL(path, root)),
  });
}
asset("index.html");
asset("privacy.txt");
for (const item of readdirSync(new URL("assets/", root), {
  withFileTypes: true,
})) {
  if (item.isFile() && /^[\w.-]+\.(js|css|wasm)$/.test(item.name))
    asset("assets/" + item.name);
}
const relay = await gateway("https://" + ip + ":" + port);
const publicCert = new X509Certificate(cert);
const server = createServer(
  {
    key,
    cert,
    minVersion: "TLSv1.2",
    requestTimeout: 10000,
    headersTimeout: 5000,
    keepAliveTimeout: 5000,
  },
  (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; worker-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; style-src 'self'; img-src 'self'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(self), microphone=(), geolocation=()",
    );
    if (
      !local.check(req.socket.remoteAddress) ||
      req.headers.host !== ip + ":" + port
    )
      return res.writeHead(403).end();
    if (["/v1/exchange", "/health", "/ready"].includes(req.url))
      return void relay.route(req, res);
    if (!["GET", "HEAD"].includes(req.method))
      return res.writeHead(405, { Allow: "GET, HEAD" }).end();
    const file = files.get(req.url);
    if (!file) return res.writeHead(404).end();
    // Public leaf only. A native client can scope trust to this one preview.
    if (req.url === "/" && req.method === "HEAD")
      res.setHeader(
        "X-CrypChat-Certificate",
        publicCert.raw.toString("base64url"),
      );
    res.writeHead(200, {
      "Content-Type": file.type,
      "Content-Length": file.body.length,
    });
    res.end(req.method === "HEAD" ? undefined : file.body);
  },
);
key.fill(0);
server.maxConnections = 96;
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close(() => relay.close()));
server.listen(port, ip, () => {
  const path =
    "target/relay-" +
    publicCert.fingerprint256.replaceAll(":", "").slice(0, 12) +
    ".pem";
  writeFileSync(new URL("../" + path, import.meta.url), cert, { flag: "wx" });
  console.log("Public certificate for the local client", path);
  console.log("Wi-Fi preview https://" + ip + ":" + port + "/");
  console.log("Temporary TLS certificate SHA-256", publicCert.fingerprint256);
});
