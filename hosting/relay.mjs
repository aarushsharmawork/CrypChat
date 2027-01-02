// One serialized beta inbox. Persist only routing metadata, never packet bodies.
const hex = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const fields = {
  open: ["peer"],
  room: ["room", "admin", "alias", "ttl", "idle"],
  roster: [],
  approve: ["id"],
  remove: ["id"],
  disconnect: [],
  send: ["packet"],
  next: [],
  ack: ["id"],
};
const fail = (status) => new Response(null, { status });
const ok = (ready, extra = {}) => Response.json({ ready, ...extra });
function valid(cmd) {
  if (!cmd || typeof cmd.op !== "string" || !Object.hasOwn(fields, cmd.op))
    return false;
  const keys = fields[cmd.op];
  if (Object.keys(cmd).length !== keys.length + 1) return false;
  return keys.every((k) => {
    const value = cmd[k];
    if (k === "ttl")
      return [3600, 86400, 604800, 1296000, 2592000].includes(value);
    if (k === "idle")
      return [86400, 604800, 1296000, 2592000, 7776000].includes(value);
    if (k === "packet")
      return (
        typeof value === "string" &&
        value.length >= 64 &&
        value.length <= 32768 &&
        /^(ccp1|ccm1|ccg1)\.[A-Za-z0-9_-]+$/.test(value)
      );
    return hex(value);
  });
}
export class Inbox {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS routes (id TEXT PRIMARY KEY, entry TEXT)",
    );
    this.routes = new Map();
    this.revoked = new Set();
    for (const { id, entry } of this.sql.exec("SELECT id,entry FROM routes")) {
      if (entry === null) this.revoked.add(id);
      else this.routes.set(id, JSON.parse(entry));
    }
    this.queue = new Map();
    this.recent = new Map();
  }
  save(id, entry) {
    this.sql.exec(
      "INSERT OR REPLACE INTO routes VALUES(?,?)",
      id,
      entry ? JSON.stringify(entry) : null,
    );
    if (entry) this.routes.set(id, entry);
    else this.revoked.add(id);
  }
  drop(id, revoke = false) {
    if (revoke) this.save(id, null);
    else this.sql.exec("DELETE FROM routes WHERE id=?", id);
    this.routes.delete(id);
    for (const [k, p] of this.queue)
      if (p.to === id || p.from === id) this.queue.delete(k);
  }
  expire(now) {
    for (const [id, r] of this.routes) {
      if (r.until > now) continue;
      if (r.room && id === r.peer)
        for (const [member, m] of this.routes)
          if (m.room === r.room && member !== id) this.drop(member);
      this.drop(id);
    }
    for (const [k, p] of this.queue) if (p.until <= now) this.queue.delete(k);
    for (const [k, until] of this.recent)
      if (until <= now) this.recent.delete(k);
  }
  async fetch(request) {
    const owner = request.headers.get("X-Owner");
    const cmd = await request.json().catch(() => null);
    if (!hex(owner) || !valid(cmd)) return fail(400);
    let mid;
    if (cmd.op === "send") {
      const bytes = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(owner + cmd.packet),
      );
      mid = Array.from(new Uint8Array(bytes), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    }
    // No await during validation and mutation. Storage writes use the object's output gate.
    const now = Math.floor(Date.now() / 1000);
    this.expire(now);
    if (this.revoked.has(owner)) return fail(403);
    const { op, peer, room, admin, ttl, idle, alias, id, packet } = cmd;
    let r = this.routes.get(owner);
    const members = (key) =>
      Array.from(this.routes).filter(([, m]) => m.room === key);
    if (op === "room") {
      const group = members(room);
      const head = this.routes.get(admin);
      if (owner !== admin && (head?.room !== room || head.peer !== admin))
        return fail(403);
      if (
        group.some(
          ([k, m]) =>
            m.peer !== admin ||
            m.ttl !== ttl ||
            m.idle !== idle ||
            (m.alias === alias && k !== owner),
        ) ||
        (r && (r.room !== room || r.alias !== alias))
      )
        return fail(409);
      if (!r) {
        if (group.length >= 16 || this.routes.size >= 256) return fail(429);
        r = {
          room,
          alias,
          ttl,
          idle,
          peer: admin,
          approved: owner === admin,
          until: now + (owner === admin ? idle : 300),
        };
        this.save(owner, r);
      }
      if (r.approved) this.refresh(owner, r, now);
      return ok(r.approved, { device: owner });
    }
    if (["roster", "approve", "remove"].includes(op)) {
      if (!r?.room || r.peer !== owner) return fail(403);
      if (id) {
        const m = this.routes.get(id);
        if (id === owner || m?.room !== r.room) return fail(403);
        if (op === "remove") {
          if (this.revoked.size >= 4096) return fail(429);
          this.drop(id, true);
        } else {
          if (m.approved) return fail(409);
          this.save(id, { ...m, approved: true, until: now + m.idle });
        }
      }
      return ok(true, {
        devices: members(r.room)
          .filter(([k]) => k !== owner)
          .map(([id, m]) => ({ id, approved: m.approved })),
      });
    }
    if (op === "open") {
      if (owner === peer || this.revoked.has(peer)) return fail(403);
      if (r && (r.room || r.peer !== peer)) return fail(409);
      if (!r) {
        if (this.routes.size >= 256) return fail(429);
        r = { peer, approved: true, until: now + 300, idle: 300, ttl: 300 };
        this.save(owner, r);
      }
    }
    if (!r) return fail(401);
    if (!r.approved) return fail(403);
    const other = this.routes.get(r.peer);
    const paired = other?.peer === owner && !other.room;
    if (op === "disconnect") {
      if (r.room) return fail(403);
      if (this.revoked.size > 4094) return fail(429);
      if (paired) this.drop(r.peer, true);
      this.drop(owner, true);
      return ok(false);
    }
    this.refresh(owner, r, now);
    const targets = r.room
      ? members(r.room)
          .filter(([k, m]) => k !== owner && m.approved)
          .map(([k]) => k)
      : paired
        ? [r.peer]
        : [];
    const ready = targets.length > 0;
    if (op === "send") {
      if (!ready) return fail(403);
      if (
        r.room
          ? !packet.startsWith("ccg1." + r.alias) || packet.length < 128
          : packet.startsWith("ccg1.")
      )
        return fail(400);
      if (this.recent.has(mid)) return ok(ready);
      const pending = Array.from(this.queue.values());
      if (
        this.recent.size >= 4096 ||
        pending.length + targets.length > 1024 ||
        targets.some((to) => pending.filter((p) => p.to === to).length >= 64)
      )
        return fail(429);
      for (const to of targets)
        this.queue.set(to + mid, {
          from: owner,
          to,
          packet,
          mid,
          until: now + r.ttl,
        });
      this.recent.set(mid, now + 300);
      this.scheduleExpiry();
    }
    if (op === "next")
      for (const p of this.queue.values())
        if (p.to === owner) return ok(ready, { packet: p.packet, id: p.mid });
    if (op === "ack" && this.queue.delete(owner + id))
      return ok(ready, { removed: true });
    return ok(ready);
  }
  refresh(owner, r, now) {
    if (now + r.idle - r.until >= 60)
      this.save(owner, { ...r, until: now + r.idle });
  }
  scheduleExpiry() {
    if (this.timer || !this.queue.size) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.expire(Math.floor(Date.now() / 1000));
      this.scheduleExpiry();
    }, 30000);
    this.timer.unref?.();
  }
}
