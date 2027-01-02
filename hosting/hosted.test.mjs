import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import test from "node:test";
import { Inbox } from "./relay.mjs";
import worker from "./worker.mjs";

const origin = "https://crypchat.sample.workers.dev";
const secret = () => randomBytes(32).toString("hex");
const sha = (key) => createHash("sha256").update(key).digest("hex");
const key = secret();
const limit = { limit: async () => ({ success: true }) };
const config = {
  SITE: origin,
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
test("access requires a registered pass and exact site, never contacts the inbox", async () => {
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
  assert.equal((await check({}, { RELAY: undefined })).status, 503);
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
function storage(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return {
    storage: {
      sql: { exec: (query, ...params) => db.prepare(query).all(...params) },
    },
  };
}
test("hosted pass checks, redaction, delivery, deletion and revocation", async (t) => {
  const inbox = new Inbox(storage(t));
  const env = {
    ...config,
    RELAY: {
      idFromName: (n) => n,
      get: () => ({
        fetch(req) {
          assert.deepEqual([...req.headers.keys()], ["x-owner"]);
          return inbox.fetch(req);
        },
      }),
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
test("group approvals survive restart, packets stay volatile and removal is durable", async (t) => {
  const ctx = storage(t);
  let inbox = new Inbox(ctx);
  const admin = secret(),
    member = secret(),
    alias = secret(),
    room = secret();
  const join = { op: "room", admin, alias, room, ttl: 3600, idle: 86400 };
  const post = (id, c) =>
    inbox.fetch(make("/v1/exchange", secret(), c, { "X-Owner": id }));
  assert.equal((await post(member, join)).status, 403);
  await post(admin, { ...join, alias: secret() });
  assert.equal((await (await post(member, join)).json()).ready, false);
  assert.equal((await post(member, { op: "next" })).status, 403);
  assert.equal((await post(member, { op: "approve", id: member })).status, 403);
  assert.equal((await post(admin, { op: "approve", id: member })).status, 200);
  const packet = "ccg1." + alias + secret();
  assert.equal((await post(member, { op: "send", packet })).status, 200);
  assert.equal(
    (await (await post(admin, { op: "next" })).json()).packet,
    packet,
  );
  clearTimeout(inbox.timer);
  inbox = new Inbox(ctx);
  assert.deepEqual(await (await post(admin, { op: "next" })).json(), {
    ready: true,
  });
  await post(admin, { op: "remove", id: member });
  inbox = new Inbox(ctx);
  assert.equal((await post(member, join)).status, 403);
});

test("delivery is recipient-only, deduplicated and expires, disconnect survives restart", async (t) => {
  const ctx = storage(t);
  let inbox = new Inbox(ctx);
  const a = secret(),
    b = secret(),
    packet = "ccm1." + secret();
  const post = (id, c) =>
    inbox.fetch(make("/v1/exchange", secret(), c, { "X-Owner": id }));
  await post(a, { op: "open", peer: b });
  assert.equal((await post(a, { op: "send", packet })).status, 403);
  await post(b, { op: "open", peer: a });
  await post(a, { op: "send", packet });
  const { id } = await (await post(b, { op: "next" })).json();
  assert.equal(
    (await (await post(a, { op: "ack", id })).json()).removed,
    undefined,
  );
  assert.equal((await (await post(b, { op: "ack", id })).json()).removed, true);
  await post(a, { op: "send", packet });
  assert.equal(
    (await (await post(b, { op: "next" })).json()).packet,
    undefined,
  );
  await post(a, { op: "send", packet: "ccm1." + secret() });
  inbox.expire(Math.floor(Date.now() / 1000) + 301);
  assert.equal(inbox.queue.size, 0);
  assert.equal((await post(b, { op: "next" })).status, 401);
  clearTimeout(inbox.timer);
  await post(a, { op: "open", peer: b });
  await post(b, { op: "open", peer: a });
  await post(a, { op: "disconnect" });
  inbox = new Inbox(ctx);
  assert.equal((await post(b, { op: "open", peer: a })).status, 403);
  assert.equal((await post(a, { op: "open", peer: b })).status, 403);
});
