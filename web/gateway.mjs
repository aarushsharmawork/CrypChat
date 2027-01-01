// The Rust process has no network listener. Only this HTTPS gateway can reach it.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const maxBytes = 33500;
function localQueue() {
  const child = spawn(
    fileURLToPath(new URL("../target/release/crypchat-relay", import.meta.url)),
    [],
    { stdio: ["pipe", "pipe", "ignore"], env: {} },
  );
  const jobs = [];
  let failed = false;
  function fail() {
    if (failed) return;
    failed = true;
    child.kill();
    while (jobs.length) jobs.shift()({ status: 503 });
  }
  child.on("error", fail);
  child.on("exit", fail);
  child.stdin.on("error", fail);
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const reply = JSON.parse(line);
      jobs.shift()(reply);
    } catch {
      fail();
    }
  });
  function call(input) {
    if (failed || jobs.length >= 128) return Promise.resolve({ status: 503 });
    return new Promise((resolve) => {
      const timer = setTimeout(fail, 3000);
      jobs.push((value) => {
        clearTimeout(timer);
        resolve(value);
      });
      child.stdin.write(input + "\n");
    });
  }
  return { call, close: () => child.stdin.end() };
}

export async function gateway(origin) {
  const relay = localQueue();
  if ((await relay.call("sweep")).status !== 200)
    throw Error("Build the Rust relay before starting the Wi-Fi preview.");
  const limits = new DatabaseSync(":memory:");
  limits.exec(
    "CREATE TABLE hits(k TEXT PRIMARY KEY, n INTEGER, until INTEGER)",
  );
  const count = limits.prepare(
    "INSERT INTO hits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1 RETURNING n",
  );
  const clear = limits.prepare("DELETE FROM hits WHERE until<=?");
  const timer = setInterval(() => {
    clear.run(Date.now());
    void relay.call("sweep");
  }, 5000);
  function close() {
    clearInterval(timer);
    relay.close();
    limits.close();
  }
  async function route(req, res) {
    const correlation = randomUUID();
    const path = req.url;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("X-Request-Id", correlation);
    function send(status, body = {}) {
      if (status === 429) res.setHeader("Retry-After", "10");
      if (status >= 400 || body.removed === true)
        console.error(
          JSON.stringify({
            time: new Date().toISOString(),
            level: status >= 400 ? "warn" : "info",
            correlation,
            path,
            status,
          }),
        );
      res
        .writeHead(status)
        .end(
          JSON.stringify(
            status >= 400 ? { error: "Request rejected", correlation } : body,
          ),
        );
    }
    try {
      const now = Date.now();
      clear.run(now);
      if (
        count.get("ip" + digest(req.socket.remoteAddress), now + 10000).n > 480
      )
        return send(429);
      const probe = path !== "/v1/exchange";
      const method = probe ? "GET" : "POST";
      if (req.method !== method) {
        res.setHeader("Allow", method);
        return send(405);
      }
      if (!probe && req.headers.origin !== origin) return send(403);
      if (!probe && req.headers["content-type"] !== "application/json")
        return send(400);
      const token = /^Bearer ([a-f0-9]{64})$/.exec(
        req.headers.authorization ?? "",
      )?.[1];
      if (!token) return send(401);
      const owner = digest(token);
      if (count.get("device" + owner, now + 10000).n > 150) return send(429);
      if (probe) {
        if (
          !req.socket.localAddress ||
          req.socket.localAddress !== req.socket.remoteAddress
        )
          return send(403);
        return send(
          path === "/health" ? 200 : (await relay.call("sweep")).status,
        );
      }
      if (Number(req.headers["content-length"]) > maxBytes) return send(413);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBytes) {
          req.resume();
          return send(413);
        }
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(400);
      }
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        typeof body.op !== "string"
      )
        return send(400);
      const { status, ...output } = await relay.call(
        JSON.stringify({ owner, body }),
      );
      send(status, output);
    } catch {
      if (!res.headersSent) send(503);
    }
  }
  return { route, close };
}
