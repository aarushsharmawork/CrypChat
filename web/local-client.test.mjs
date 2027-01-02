import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { pathToFileURL } from "node:url";
import {
  client,
  command,
  configuration,
  loadAssets,
  reply,
} from "./local-client.mjs";

test("only verified files are served from memory", (t) => {
  const dir = mkdtempSync(new URL("../target/local-test-", import.meta.url));
  t.after(() => rmSync(dir, { recursive: true }));
  const root = pathToFileURL(dir + "/");
  mkdirSync(new URL("dist/", root));
  const manifest = {};
  for (const file of ["index.html", "privacy.txt"]) {
    writeFileSync(new URL("dist/" + file, root), file);
    manifest[file] = createHash("sha256").update(file).digest("hex");
  }
  writeFileSync(new URL("manifest.json", root), JSON.stringify(manifest));
  const loaded = loadAssets(root);
  writeFileSync(new URL("dist/index.html", root), "changed");
  assert.equal(loaded.get("/").data.toString(), "index.html");
  assert.throws(() => loadAssets(root), /Changed web file/);
});

test("relay requires a canonical private HTTPS origin with its own certificate", () => {
  for (const url of [
    "http://10.0.0.2:8443",
    "https://127.0.0.1:8443",
    "https://example.org:8443",
    "https://10.0.0.2:8443/path",
    "https://10.0.0.2:443",
  ])
    assert.throws(() => configuration(url, ""), /Invalid relay address/);
  assert.throws(() => configuration("https://10.0.0.2:8443", ""));
});

test("only expected delivery fields cross the boundary", () => {
  const item = {
    id: "a".repeat(64),
    packet: "ccm1." + "x".repeat(80),
    ready: true,
  };
  assert.deepEqual(reply(item, "next"), item);
  assert.deepEqual(command({ op: "ack", id: item.id }), {
    op: "ack",
    id: item.id,
  });
  assert.throws(() => command({ op: "send", packet: "plaintext" }));
  assert.throws(() => command({ op: "next", extra: "field" }));
  assert.throws(() => reply({ ...item, packet: "<html>" }, "next"));
  assert.throws(() => reply({ ...item, url: "other" }, "next"));
  assert.throws(() => reply(item, "open"));
});

test("private group delivery excludes invitations and local vault fields", () => {
  const room = {
    op: "room",
    room: "a".repeat(64),
    admin: "b".repeat(64),
    alias: "c".repeat(64),
    ttl: 3600,
    idle: 86400,
  };
  assert.deepEqual(command(room), room);
  const device = "d".repeat(64);
  for (const op of ["approve", "remove"]) {
    assert.deepEqual(command({ op, id: device }), { op, id: device });
    assert.throws(() => command({ op, id: "bad" }));
  }
  assert.deepEqual(command({ op: "disconnect" }), { op: "disconnect" });
  assert.deepEqual(reply({ ready: false, device }, "room"), {
    ready: false,
    device,
  });
  assert.throws(() =>
    reply(
      { ready: true, devices: [{ id: device, approved: true, name: "test" }] },
      "roster",
    ),
  );
  for (const extra of [
    { ttl: 300 },
    { idle: 10 },
    { invite: "private" },
    { password: "ignored" },
    { alias: "invalid" },
  ])
    assert.throws(() => command({ ...room, ...extra }));
  const send = { op: "send", packet: "ccg1." + room.alias + "x".repeat(120) };
  assert.deepEqual(command(send), send);
  assert.throws(() => command({ ...send, secret: "private" }));
  assert.throws(() => reply({ ready: true, secret: "private" }, "room"));
});

test("local requests enforce host, origin, script policy and asset allowlist", async (t) => {
  const server = client(
    new Map([["/", { type: "text/html", data: Buffer.from("ok") }]]),
    null,
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const get = (path, headers = {}, method = "GET") =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
          method,
          headers: { host: "127.0.0.1:47831", ...headers },
        },
        (res) => {
          res.resume();
          resolve(res);
        },
      );
      req.on("error", reject);
      req.end();
    });
  const page = await get("/");
  assert.equal(page.statusCode, 200);
  assert.match(page.headers["content-security-policy"], /connect-src 'self'/);
  assert.equal((await get("/manifest.json")).statusCode, 404);
  assert.equal((await get("/", { host: "other.invalid" })).statusCode, 403);
  assert.equal(
    (await get("/v1/exchange", { origin: "https://other.invalid" }, "POST"))
      .statusCode,
    403,
  );
  assert.equal((await get("/v1/exchange", {}, "POST")).statusCode, 403);
});
test("pinned client forwards only permitted direct retention parameters", () => {
  const peer = "a".repeat(64),
    packet = "ccm1." + peer;
  for (const cmd of [
    { op: "open", peer, idle: 86400 },
    { op: "send", packet, ttl: 2592000 },
  ])
    assert.deepEqual(command(cmd), cmd);
  assert.throws(() => command({ op: "send", packet, ttl: 2592001 }));
  assert.throws(() => command({ op: "open", peer, idle: 1 }));
});
