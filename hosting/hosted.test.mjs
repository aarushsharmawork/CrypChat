import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes, createHash } from "node:crypto";
import test from "node:test";
import { createRelay } from "./relay.mjs";
import worker from "./worker.mjs";

const origin = "https://crypchat.sample.workers.dev";
const secret = () => randomBytes(32).toString("hex");
const sha = (key) => createHash("sha256").update(key).digest("hex");
const key = secret();
const limit = { limit: async () => ({ success: true }) };
const config = {
  SITE: origin,
  GATEWAY_KEY: secret(),
  DEVICE_HASHES: sha(key),
  IP_LIMIT: limit,
  DEVICE_LIMIT: limit,
};
function make(path, token = secret(), data, headers = {}) {
  const body = data && JSON.stringify(data);
  return new Request(origin + path, {
    method: "POST",
    body,
    headers: {
      Origin: origin,
      "CF-Connecting-IP": "192.0.2.1",
      Authorization: "Bearer " + token,
      "X-CrypChat-Device": key,
      "Content-Type": "application/json",
      ...(body ? { "Content-Length": String(Buffer.byteLength(body)) } : {}),
      ...headers,
    },
  });
}
test("access requires a registered pass and exact site, never contacts the private gateway", async () => {
  let calls = 0;
  const env = {
    ...config,
    RELAY: {
      fetch() {
        calls++;
        throw Error();
      },
    },
  };
  const check = (headers = {}, opts = {}, path = "/v1/access") =>
    worker.fetch(make(path, secret(), null, headers), { ...env, ...opts });
  assert.equal((await check()).status, 204);
  assert.equal((await check({ Origin: origin + ".example.org" })).status, 403);
  assert.equal((await check({ "X-CrypChat-Device": "" })).status, 401);
  assert.equal((await check({}, { DEVICE_HASHES: sha(secret()) })).status, 403);
  assert.equal((await check({}, { GATEWAY_KEY: undefined })).status, 503);
  assert.equal((await check({}, {}, "/ready")).status, 404);
  assert.equal((await check({}, {}, "/v1/exchange?test")).status, 404);
  for (const name of ["IP_LIMIT", "DEVICE_LIMIT"]) {
    const denied = await check(
      {},
      { [name]: { limit: async () => ({ success: false }) } },
    );
    assert.equal(denied.status, 429);
    assert.equal(denied.headers.get("Retry-After"), "10");
  }
  assert.equal(
    (
      await worker.fetch(
        make(
          "/v1/exchange",
          secret(),
          { op: "next" },
          { "Content-Length": "33501" },
        ),
        env,
      )
    ).status,
    413,
  );
  assert.equal(
    (
      await worker.fetch(
        make("/v1/exchange", secret(), { op: "next" }, { Authorization: "" }),
        env,
      )
    ).status,
    401,
  );
  assert.equal(calls, 0);
});
test("private gateway checks credentials and proxies real Rust open, send, receive, delete and revocation", async (t) => {
  await assert.rejects(
    createRelay(origin + ".example.org", config.GATEWAY_KEY),
  );
  const server = await createRelay(origin, config.GATEWAY_KEY);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const local = "http://127.0.0.1:" + server.address().port;
  assert.equal(
    (await fetch(local + "/v1/exchange", { method: "POST" })).status,
    403,
  );
  assert.equal(
    (
      await fetch(local + "/ready", {
        headers: { "X-CrypChat-Gateway": config.GATEWAY_KEY },
      })
    ).status,
    403,
  );
  const env = {
    ...config,
    RELAY: {
      async fetch(req) {
        assert.equal(req.url, "http://relay.internal/v1/exchange");
        assert.equal(req.headers.has("X-CrypChat-Device"), false);
        assert.equal(req.headers.has("cookie"), false);
        return fetch(local + "/v1/exchange", {
          method: req.method,
          headers: req.headers,
          body: await req.arrayBuffer(),
        });
      },
    },
  };
  const exchange = (token, data, device = key) =>
    worker.fetch(
      make("/v1/exchange", token, data, {
        Cookie: "should-be-dropped",
        "X-CrypChat-Device": device,
      }),
      env,
    );
  const a = secret(),
    b = secret(),
    second = secret();
  env.DEVICE_HASHES += "," + sha(second);
  const post = async (token, body) => {
    const value = await exchange(token, body, token === a ? key : second);
    assert.equal(value.status, 200);
    return value.json();
  };
  assert.equal(
    (await exchange(a, { op: "next", unexpected: true })).status,
    400,
  );
  assert.equal((await post(a, { op: "open", peer: sha(b) })).ready, false);
  assert.equal((await post(b, { op: "open", peer: sha(a) })).ready, true);
  const packet = "ccm1." + secret();
  await post(a, { op: "send", packet });
  const { packet: got, id } = await post(b, { op: "next" });
  assert.equal(got, packet);
  assert.equal((await post(b, { op: "ack", id })).removed, true);
  assert.equal((await post(b, { op: "next" })).packet, undefined);
  env.DEVICE_HASHES = sha(second);
  assert.equal((await exchange(a, { op: "next" })).status, 403);
  assert.equal((await post(b, { op: "next" })).ready, true);
});
