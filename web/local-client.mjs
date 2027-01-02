// Run from the independently verified beta archive. No code is fetched from the relay.
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { request } from "node:https";
import { checkServerIdentity } from "node:tls";
import { isIPv4 } from "node:net";

const host = "127.0.0.1";
const port = 47831;
const local = "http://" + host + ":" + port;
const limit = 33500;
const types = {
  html: "text/html; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  css: "text/css",
  js: "text/javascript",
  wasm: "application/wasm",
};
const policy =
  "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; worker-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; style-src 'self'; img-src 'self'";

export function loadAssets(root) {
  const files = new Map();
  const manifest = JSON.parse(
    readFileSync(new URL("manifest.json", root), "utf8"),
  );
  for (const [name, digest] of Object.entries(manifest)) {
    if (
      !/^(?:index\.html|privacy\.txt|assets\/[\w.-]+\.(?:wasm|js|css))$/.test(
        name,
      )
    )
      throw Error("Unexpected file");
    const data = readFileSync(new URL("dist/" + name, root));
    if (createHash("sha256").update(data).digest("hex") !== digest)
      throw Error("Changed web file");
    files.set(name === "index.html" ? "/" : "/" + name, {
      data,
      type: types[name.split(".").pop()],
    });
  }
  if (!files.has("/") || !files.has("/privacy.txt"))
    throw Error("Incomplete build");
  return files;
}

export function configuration(address, pem) {
  const url = new URL(address);
  if (
    url.origin !== address ||
    url.protocol !== "https:" ||
    !isIPv4(url.hostname) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname) ||
    Number(url.port) < 1024
  )
    throw Error("Invalid relay address");
  const cert = new X509Certificate(pem);
  if (
    !cert.checkIP(url.hostname) ||
    Date.now() < Date.parse(cert.validFrom) ||
    Date.now() >= Date.parse(cert.validTo)
  )
    throw Error("Check relay certificate");
  return { url, cert };
}

const digest = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const packet = (value) =>
  typeof value === "string" &&
  value.length >= 64 &&
  value.length <= 32768 &&
  /^cc[pmg]1\.[\w-]+$/.test(value);
export function command(input) {
  const { op, peer, id, packet: body } = input;
  const count = Object.keys(input).length;
  if (op === "room" && count === 6) {
    const { room, admin, alias, ttl, idle } = input;
    if (
      [room, admin, alias].every(digest) &&
      [3600, 86400, 604800, 1296000, 2592000].includes(ttl) &&
      [86400, 604800, 1296000, 2592000, 7776000].includes(idle)
    )
      return { op, room, admin, alias, ttl, idle };
  }
  if (["next", "disconnect", "roster"].includes(op) && count === 1)
    return { op };
  if (["approve", "remove"].includes(op) && count === 2 && digest(id))
    return { op, id };
  if (
    count === 3 &&
    op === "open" &&
    digest(peer) &&
    [86400, 604800, 1296000, 2592000, 7776000].includes(input.idle)
  )
    return { op, peer, idle: input.idle };
  if (
    count === 3 &&
    op === "send" &&
    packet(body) &&
    !body.startsWith("ccg1.") &&
    [3600, 86400, 604800, 1296000, 2592000].includes(input.ttl)
  )
    return { op, packet: body, ttl: input.ttl };
  if (count === 2) {
    if (op === "open" && digest(peer)) return { op, peer };
    if (op === "ack" && digest(id)) return { op, id };
    if (op === "send" && packet(body)) return { op, packet: body };
  }
  throw Error("Invalid delivery request");
}

export function reply(input, op) {
  const { ready, id, packet: body, removed } = input;
  if (typeof ready !== "boolean") throw Error("Missing status");
  const output = { ready };
  if (op === "room" && digest(input.device)) output.device = input.device;
  if (
    ["approve", "remove", "roster"].includes(op) &&
    Array.isArray(input.devices) &&
    input.devices.length <= 15 &&
    input.devices.every(
      (d) =>
        d &&
        Object.keys(d).length === 2 &&
        digest(d.id) &&
        typeof d.approved === "boolean",
    )
  )
    output.devices = input.devices;
  if (op === "next" && digest(id) && packet(body))
    Object.assign(output, { id, packet: body });
  if (op === "ack" && removed === true) output.removed = true;
  if (Object.keys(input).length !== Object.keys(output).length)
    throw Error("Unexpected delivery data");
  return output;
}

async function readJSON(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw Error("Delivery size exceeded");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function exchange({ url, cert }, authorization, body) {
  const response = await new Promise((resolve, reject) => {
    const upstream = request(
      new URL("/v1/exchange", url),
      {
        method: "POST",
        agent: false,
        ca: cert.toString(),
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        signal: AbortSignal.timeout(4500),
        checkServerIdentity(name, peer) {
          return (
            checkServerIdentity(name, peer) ||
            (peer.raw.equals(cert.raw)
              ? undefined
              : Error("Relay certificate changed"))
          );
        },
        headers: {
          origin: url.origin,
          authorization,
          "content-type": "application/json",
        },
      },
      resolve,
    );
    upstream.on("error", reject);
    upstream.end(JSON.stringify(body));
  });
  if (
    response.statusCode !== 200 ||
    response.headers["content-type"] !== "application/json"
  ) {
    response.destroy();
    return [response.statusCode === 429 ? 429 : 502, {}];
  }
  return [200, reply(await readJSON(response), body.op)];
}

export function client(files, relay) {
  return createServer(
    { headersTimeout: 5000, requestTimeout: 10000 },
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Security-Policy", policy);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      res.setHeader(
        "Permissions-Policy",
        "camera=(self), microphone=(), geolocation=()",
      );
      if (
        req.headers.host !== new URL(local).host ||
        (req.headers.origin && req.headers.origin !== local)
      )
        return res.writeHead(403).end();
      if (req.url === "/v1/exchange") {
        if (
          req.method !== "POST" ||
          req.headers.origin !== local ||
          req.headers["content-type"] !== "application/json" ||
          !/^Bearer [a-f0-9]{64}$/.test(req.headers.authorization ?? "")
        )
          return res.writeHead(403).end();
        let body;
        try {
          body = command(await readJSON(req));
        } catch {
          return res.writeHead(400).end();
        }
        try {
          const [status, data] = await exchange(
            relay,
            req.headers.authorization,
            body,
          );
          return res
            .writeHead(status, { "Content-Type": "application/json" })
            .end(JSON.stringify(data));
        } catch {
          return res.writeHead(502).end();
        }
      }
      const file = files.get(req.url);
      if (!file || !["GET", "HEAD"].includes(req.method))
        return res.writeHead(404).end();
      if (req.url === "/" && req.method === "HEAD") {
        res.setHeader("X-CrypChat-Relay", relay.url.origin);
        res.setHeader(
          "X-CrypChat-Certificate",
          relay.cert.raw.toString("base64url"),
        );
      }
      res.writeHead(200, {
        "Content-Type": file.type,
        "Content-Length": file.data.length,
      });
      res.end(req.method === "HEAD" ? undefined : file.data);
    },
  );
}

if (import.meta.main) {
  try {
    const files = loadAssets(new URL("./", import.meta.url));
    const relay = configuration(process.argv[2], readFileSync(process.argv[3]));
    const server = client(files, relay);
    server.maxConnections = 64;
    server.on("error", () => {
      console.error("Local client unavailable. Do not open the site.");
      process.exitCode = 1;
    });
    server.listen(port, host, () => {
      console.log(
        "Confirm relay SHA-256 with the host",
        relay.cert.fingerprint256,
      );
      console.log("Then open the local client", local);
    });
  } catch {
    console.error(
      "Check the verified archive, private HTTPS address (no trailing slash) and public PEM file.",
    );
    process.exitCode = 1;
  }
}
