// The cache is a disposable in-memory database. Never open a disk path here.
use super::Command;
use rusqlite::{Connection, OptionalExtension, Result, params};
use serde_json::{Value, json};
use sha3::{Digest, Sha3_256};

const LIFETIME: i64 = 300;
const MAX_DEVICES: i64 = 256;
const MAX_INBOX: i64 = 64;
const MAX_PENDING: i64 = 1024;

pub struct Inbox(Connection);
impl Inbox {
    pub fn new() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY;
            PRAGMA journal_mode=MEMORY; PRAGMA foreign_keys=ON;
            CREATE TABLE devices(owner TEXT PRIMARY KEY,peer TEXT NOT NULL,expires INTEGER NOT NULL,
            room TEXT,alias TEXT,ttl INTEGER NOT NULL DEFAULT 300,idle INTEGER NOT NULL DEFAULT 300,
            approved INTEGER NOT NULL DEFAULT 1, UNIQUE(room,alias));
            CREATE TABLE revoked(owner TEXT PRIMARY KEY);
            CREATE INDEX stale ON devices(expires);
            CREATE TABLE queue(id TEXT PRIMARY KEY,sender TEXT NOT NULL REFERENCES devices(owner) ON DELETE CASCADE,recipient TEXT NOT NULL REFERENCES devices(owner) ON DELETE CASCADE,
                packet TEXT NOT NULL,expires INTEGER NOT NULL);
            CREATE INDEX by_sender ON queue(sender);
            CREATE INDEX by_device ON queue(recipient);
            CREATE INDEX overdue ON queue(expires);
            CREATE TABLE retired(id TEXT PRIMARY KEY,expires INTEGER NOT NULL);
            CREATE INDEX cutoff ON retired(expires);")?;
        Ok(Self(conn))
    }
    pub fn expire(&mut self, now: i64) -> Result<()> {
        let tx = self.0.transaction()?;
        tx.execute("DELETE FROM queue WHERE expires<=?1", [now])?;
        tx.execute("DELETE FROM retired WHERE expires<=?1", [now])?;
        tx.execute("DELETE FROM devices WHERE room IN (SELECT room FROM devices WHERE room IS NOT NULL AND owner=peer AND expires<=?1)",[now])?;
        tx.execute("DELETE FROM devices WHERE expires<=?1", [now])?;
        tx.commit()
    }
    pub fn exchange(&mut self, owner: &str, op: Command, now: i64) -> Result<Value> {
        let tx = self.0.transaction()?;
        let revoked: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM revoked WHERE owner=?1)",
            [owner],
            |r| r.get(0),
        )?;
        if revoked {
            return Ok(json!({"status":403}));
        }
        // A device is the authenticated bearer digest, never a username or a claimed sender.
        if matches!(
            op,
            Command::Roster {} | Command::Approve { .. } | Command::Remove { .. }
        ) {
            let room: Option<String> = tx
                .query_row(
                    "SELECT room FROM devices WHERE owner=?1 AND peer=owner AND room IS NOT NULL",
                    [owner],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(room) = room else {
                return Ok(json!({"status":403}));
            };
            match &op{
                Command::Approve{id}=>{
                    if tx.execute("UPDATE devices SET approved=1,expires=?3+idle WHERE owner=?1 AND room=?2 AND owner!=peer AND approved=0",params![id,room,now])?!=1{return Ok(json!({"status":409}))}
                }
                Command::Remove{id}=>{
                    if tx.execute("DELETE FROM devices WHERE owner=?1 AND room=?2 AND owner!=peer",params![id,room])?!=1{return Ok(json!({"status":403}))}
                    if tx.query_row("SELECT COUNT(*) FROM revoked",[],|r|r.get::<_,i64>(0))?>=4096{return Ok(json!({"status":429}))}
                    tx.execute("INSERT INTO revoked VALUES(?1)",[id])?;
                }
                _=>{}
            }
            let devices=tx.prepare("SELECT owner,approved FROM devices WHERE room=?1 AND owner<>peer ORDER BY rowid")?
                .query_map([room],|r|Ok(json!({"id":r.get::<_,String>(0)?,"approved":r.get::<_,bool>(1)?})))?.collect::<Result<Vec<_>>>()?;
            tx.commit()?;
            return Ok(json!({"status":200,"ready":true,"devices":devices}));
        }
        if matches!(op, Command::Disconnect {}) {
            let peer: Option<String> = tx
                .query_row(
                    "SELECT peer FROM devices WHERE owner=?1 AND room IS NULL",
                    [owner],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(peer) = peer else {
                return Ok(json!({"status":403}));
            };
            if tx.query_row("SELECT COUNT(*) FROM revoked", [], |r| r.get::<_, i64>(0))? > 4094 {
                return Ok(json!({"status":429}));
            }
            // Only revoke both ends of a reciprocal pairing. Never trust an unconfirmed peer field.
            tx.execute("INSERT INTO revoked SELECT owner FROM devices WHERE room IS NULL AND (owner=?1 OR (owner=?2 AND peer=?1))",params![owner,peer])?;
            tx.execute(
                "DELETE FROM devices WHERE room IS NULL AND (owner=?1 OR (owner=?2 AND peer=?1))",
                params![owner, peer],
            )?;
            tx.commit()?;
            return Ok(json!({"status":200,"ready":false}));
        }
        if let Command::Room {
            room,
            admin,
            alias,
            ttl,
            idle,
        } = &op
        {
            let policy = tx
                .query_row(
                    "SELECT peer,ttl,idle FROM devices WHERE room=?1 AND owner=peer",
                    [room],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, i64>(1)?,
                            r.get::<_, i64>(2)?,
                        ))
                    },
                )
                .optional()?;
            if policy.is_none() && owner != admin {
                return Ok(json!({"status":403}));
            }
            if policy.is_some_and(|p| p != (admin.clone(), *ttl, *idle)) {
                return Ok(json!({"status":403}));
            }
            let conflict:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM devices WHERE (owner=?1 OR (room=?2 AND alias=?3)) AND NOT (owner=?1 AND room IS ?2 AND alias IS ?3))",params![owner,room,alias],|r|r.get(0))?;
            if conflict {
                return Ok(json!({"status":409}));
            }
            let full:bool=tx.query_row("SELECT NOT EXISTS(SELECT 1 FROM devices WHERE owner=?1) AND ((SELECT count(*) FROM devices WHERE room=?2)>=16 OR (SELECT count(*) FROM devices)>=?3)",params![owner,room,MAX_DEVICES],|r|r.get(0))?;
            if full {
                return Ok(json!({"status":429}));
            }
            tx.execute("INSERT INTO devices(owner,peer,expires,room,alias,ttl,idle,approved) VALUES(?1,?2,?3,?4,?5,?6,?7,?1=?2) ON CONFLICT(owner) DO UPDATE SET expires=CASE WHEN approved THEN ?8 ELSE expires END",
                params![owner,admin,now+if owner==admin{*idle}else{LIFETIME},room,alias,ttl,idle,now+idle])?;
            let approved: bool = tx.query_row(
                "SELECT approved FROM devices WHERE owner=?1",
                [owner],
                |r| r.get(0),
            )?;
            tx.commit()?;
            return Ok(json!({"status":200,"ready":approved,"device":owner}));
        }
        if tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM devices WHERE owner=?1 AND approved=0)",
            [owner],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(json!({"status":403}));
        }
        let group = tx
            .query_row(
                "SELECT room,alias,ttl,idle FROM devices WHERE owner=?1 AND room IS NOT NULL",
                [owner],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, i64>(3)?,
                    ))
                },
            )
            .optional()?;
        if group.is_some() && matches!(op, Command::Open { .. }) {
            return Ok(json!({"status":409}));
        }
        let until = now + group.as_ref().map_or(LIFETIME, |g| g.3);
        let paired: Option<String> = tx
            .query_row("SELECT peer FROM devices WHERE owner=?1", [owner], |row| {
                row.get(0)
            })
            .optional()?;
        let peer = if let Command::Open { ref peer, idle } = op {
            if let Some(existing) = paired {
                if peer != &existing {
                    return Ok(json!({"status":409}));
                }
            } else {
                let count: i64 = tx.query_row("SELECT count(*) FROM devices", [], |r| r.get(0))?;
                if count >= MAX_DEVICES {
                    return Ok(json!({"status":429}));
                }
                tx.execute(
                    "INSERT INTO devices(owner,peer,expires) VALUES(?1,?2,?3)",
                    params![owner, peer, until],
                )?;
            }
            let duration = idle.unwrap_or(LIFETIME);
            tx.execute(
                "UPDATE devices SET idle=?2,expires=?3+?2 WHERE owner=?1 AND idle!=?2",
                params![owner, duration, now],
            )?;
            peer.clone()
        } else if let Some(p) = paired {
            p
        } else {
            return Ok(json!({"status":401}));
        };
        tx.execute(
            "UPDATE devices SET expires=MAX(expires,?2+idle) WHERE owner=?1",
            params![owner, now],
        )?;
        let ready: bool = if let Some((room, ..)) = &group {
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM devices WHERE room=?1 AND owner<>?2 AND approved=1)",
                params![room, owner],
                |r| r.get(0),
            )?
        } else {
            tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM devices WHERE owner=?1 AND peer=?2 AND room IS NULL)",
                [peer.as_str(), owner],
                |r| r.get(0),
            )?
        };
        let mut reply = json!({"status":200,"ready":ready});
        match op {
            Command::Open { .. } => {}
            Command::Room { .. }
            | Command::Roster {}
            | Command::Approve { .. }
            | Command::Remove { .. }
            | Command::Disconnect {} => return Ok(json!({"status":400})),
            Command::Send {
                packet,
                ttl: requested,
            } => {
                if !ready {
                    return Ok(json!({"status":403}));
                }
                let (recipients, deadline) = if let Some((room, alias, ttl, _)) = &group {
                    if requested.is_some()
                        || !packet.starts_with(&format!("ccg1.{alias}"))
                        || packet.len() < 128
                    {
                        return Ok(json!({"status":400}));
                    }
                    let mut q = tx.prepare(
                        "SELECT owner FROM devices WHERE room=?1 AND owner<>?2 AND approved=1",
                    )?;
                    (
                        q.query_map(params![room, owner], |r| r.get(0))?
                            .collect::<Result<Vec<String>>>()?,
                        now + ttl,
                    )
                } else {
                    if packet.starts_with("ccg1.") {
                        return Ok(json!({"status":400}));
                    }
                    (vec![peer], now + requested.unwrap_or(LIFETIME))
                };
                for peer in recipients {
                    let id = format!(
                        "{:x}",
                        Sha3_256::digest(
                            [owner.as_bytes(), peer.as_bytes(), packet.as_bytes()].concat()
                        )
                    );
                    let duplicate:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM retired WHERE id=?1 UNION ALL SELECT 1 FROM queue WHERE id=?1)",[&id],|r|r.get(0))?;
                    if !duplicate {
                        let (local,total):(i64,i64)=tx.query_row("SELECT (SELECT count(*) FROM queue WHERE recipient=?1),count(*) FROM queue",[peer.as_str()],|r|Ok((r.get(0)?,r.get(1)?)))?;
                        if local >= MAX_INBOX || total >= MAX_PENDING {
                            return Ok(json!({"status":429}));
                        }
                        if requested.is_some() {
                            tx.execute(
                                "UPDATE devices SET expires=MAX(expires,?1) WHERE idle=300 AND owner IN (?2,?3)",
                                params![deadline, owner, peer],
                            )?;
                        }
                        tx.execute(
                            "INSERT INTO queue VALUES(?1,?2,?3,?4,?5)",
                            params![id, owner, peer, packet, deadline],
                        )?;
                    }
                }
            }
            Command::Next {} => {
                if let Some((id, packet)) = tx
                    .query_row(
                        "SELECT id,packet FROM queue WHERE recipient=?1 ORDER BY rowid LIMIT 1",
                        [owner],
                        |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                    )
                    .optional()?
                {
                    reply["id"] = json!(id);
                    reply["packet"] = json!(packet);
                }
            }
            Command::Ack { id } => {
                // Owning recipient only. Retain a short-lived hash, never the body.
                let removed = tx.execute(
                    "DELETE FROM queue WHERE recipient=?1 AND id=?2",
                    [owner, &id],
                )?;
                if removed == 1 {
                    reply["removed"] = json!(true);
                    tx.execute(
                        "INSERT INTO retired VALUES(?1,?2)",
                        params![id, now + LIFETIME],
                    )?;
                }
            }
        }
        tx.commit()?;
        Ok(reply)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dispatch;
    #[test]
    fn room_delivery_and_expiry() {
        let mut db = Inbox::new().unwrap();
        let (a, b, c) = ("a".repeat(64), "b".repeat(64), "c".repeat(64));
        let mut now = 0;
        let room = |alias: &str| json!({"op":"room","admin":a,"room":"f".repeat(64),"alias":alias,"ttl":3600,"idle":86400});
        let next = json!({"op":"next"});
        let send = json!({"op":"send","packet":format!("ccg1.{a}{}","x".repeat(160))});
        macro_rules! call { ($who:expr,$op:expr)=>{dispatch(&mut db,&json!({"owner":$who,"body":$op}).to_string(),now).unwrap()}; }
        assert_eq!(call!(b, room(&b))["status"], 403);
        assert_eq!(call!(a, room(&a))["status"], 200);
        let mut forged = room(&b);
        forged["ttl"] = json!(86400);
        assert_eq!(call!(b, forged)["status"], 403);
        forged["ttl"] = json!(1);
        assert_eq!(call!(b, forged)["status"], 400);
        assert_eq!(call!(b, room(&a))["status"], 409);
        assert_eq!(call!(b, room(&b))["status"], 200);
        assert_eq!(call!(c, room(&c))["status"], 200);
        assert_eq!(call!(b, next)["status"], 403);
        assert_eq!(call!(a, send)["status"], 403);
        assert_eq!(call!(b, json!({"op":"approve","id":c}))["status"], 403);
        assert_eq!(
            call!(a, json!({"op":"roster"}))["devices"][0]["approved"],
            false
        );
        for id in [&b, &c] {
            assert_eq!(call!(a, json!({"op":"approve","id":id}))["status"], 200);
        }
        assert_eq!(call!(b, send)["status"], 400);
        assert_eq!(call!(a, send)["status"], 200);
        assert_eq!(call!(a, send)["status"], 200);
        let item = call!(b, next);
        let ack = json!({"op":"ack","id":item["id"]});
        assert_eq!(call!(c, ack)["removed"], Value::Null);
        assert_eq!(call!(b, ack)["removed"], true);
        assert!(call!(b, next)["packet"].is_null());
        assert_eq!(call!(b, json!({"op":"remove","id":c}))["status"], 403);
        assert_eq!(call!(a, json!({"op":"remove","id":b}))["status"], 200);
        assert_eq!(call!(b, room(&b))["status"], 403);
        assert_eq!(call!(b, next)["status"], 403);
        now = 3599;
        assert_eq!(call!(c, next)["packet"], send["packet"]);
        now = 3600;
        assert!(call!(c, next)["packet"].is_null());
        now = 86400;
        assert_eq!(call!(c, next)["status"], 401);
    }
    #[test]
    fn disconnect_only_revokes_reciprocal_devices() {
        let mut db = Inbox::new().unwrap();
        let (a, b, c) = ("a".repeat(64), "b".repeat(64), "c".repeat(64));
        macro_rules! call { ($who:expr,$op:expr)=>{dispatch(&mut db,&json!({"owner":$who,"body":$op}).to_string(),0).unwrap()}; }
        for (id, peer) in [(&a, &b), (&b, &a), (&c, &a)] {
            assert_eq!(call!(id, json!({"op":"open","peer":peer}))["status"], 200);
        }
        let close = json!({"op":"disconnect"});
        assert_eq!(call!(c, close)["status"], 200);
        assert_eq!(
            call!(
                a,
                json!({"op":"send","packet":format!("ccp1.{}","q".repeat(150))})
            )["status"],
            200
        );
        assert_eq!(call!(a, close)["status"], 200);
        assert_eq!(call!(b, json!({"op":"next"}))["status"], 403);
        assert_eq!(call!(b, json!({"op":"open","peer":a}))["status"], 403);
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM queue", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn inactive_registration_clears_both_directions_and_spares_peer() {
        let mut db = Inbox::new().unwrap();
        let (a, b) = ("a".repeat(64), "b".repeat(64));
        let mut call = |who: &str, body: Value, now: i64| {
            dispatch(&mut db, &json!({"owner":who,"body":body}).to_string(), now).unwrap()
        };
        assert_eq!(
            call(&a, json!({"op":"open","peer":b,"idle":1}), 0)["status"],
            400
        );
        call(&a, json!({"op":"open","peer":b,"idle":86400}), 0);
        call(&b, json!({"op":"open","peer":a,"idle":7776000}), 0);
        for sender in [&a, &b] {
            assert_eq!(
                call(
                    sender,
                    json!({"op":"send","packet":format!("ccm1.{sender}"),"ttl":2592000}),
                    0
                )["status"],
                200
            );
        }
        assert!(call(&b, json!({"op":"next"}), 86399)["packet"].is_string());
        assert_eq!(call(&a, json!({"op":"next"}), 86400)["status"], 401);
        let next = call(&b, json!({"op":"next"}), 86400);
        assert_eq!(next["status"], 200);
        assert!(next["packet"].is_null());
        assert_eq!(
            db.0.query_row("SELECT COUNT(*) FROM queue", [], |row| row.get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn selected_deadlines_survive_short_route_leases() {
        for ttl in [3600, 86400, 604800, 1296000, 2592000] {
            let mut db = Inbox::new().unwrap();
            let (a, b) = ("a".repeat(64), "b".repeat(64));
            let mut call = |who: &str, body: Value, now: i64| {
                dispatch(&mut db, &json!({"owner":who,"body":body}).to_string(), now).unwrap()
            };
            call(&a, json!({"op":"open","peer":b}), 0);
            call(&b, json!({"op":"open","peer":a}), 0);
            let packet = format!("ccm1.{}", "q".repeat(80));
            assert_eq!(
                call(&a, json!({"op":"send","packet":packet,"ttl":2592001}), 0)["status"],
                400
            );
            assert_eq!(
                call(&a, json!({"op":"send","packet":packet,"ttl":ttl}), 0)["status"],
                200
            );
            call(&b, json!({"op":"next"}), 1);
            assert_eq!(call(&b, json!({"op":"next"}), ttl - 1)["packet"], packet);
            assert!(call(&b, json!({"op":"next"}), ttl)["packet"].is_null());
        }
    }
    #[test]
    fn delete_on_commit_and_expire() {
        let mut db = Inbox::new().unwrap();
        let mut now = 0;
        let (a, b, c) = ("a".repeat(64), "b".repeat(64), "c".repeat(64));
        let next = json!({"op":"next"});
        let send = json!({"op":"send","packet":format!("ccp1.{}","a".repeat(200))});
        macro_rules! call { ($who:expr,$op:expr)=>{dispatch(&mut db,&json!({"owner":$who,"body":$op}).to_string(),now).unwrap()}; }
        assert_eq!(call!(a, next)["status"], 401);
        assert_eq!(call!(a, json!({"op":"open","peer":b}))["ready"], false);
        assert_eq!(call!(a, send)["status"], 403);
        assert_eq!(call!(b, json!({"op":"open","peer":a}))["ready"], true);
        assert_eq!(call!(a, json!({"op":"open","peer":c}))["status"], 409);
        assert_eq!(call!(a, json!({"op":"next","recipient":b}))["status"], 400);
        assert_eq!(
            call!(a, json!({"op":"send","packet":"plaintext"}))["status"],
            400
        );
        assert_eq!(call!(a, send)["status"], 200);
        assert_eq!(call!(a, next)["packet"], Value::Null);
        let first = call!(b, next);
        assert_eq!(first["packet"], send["packet"]);
        let ack = json!({"op":"ack","id":first["id"]});
        call!(a, ack);
        assert_eq!(call!(b, next), first);
        call!(b, ack);
        assert_eq!(
            db.0.query_row("SELECT count(*) FROM queue", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            0
        );
        call!(b, ack);
        call!(a, send);
        assert_eq!(call!(b, next)["packet"], Value::Null);
        call!(
            a,
            json!({"op":"send","packet":format!("ccm1.{}","x".repeat(256))})
        );
        now = LIFETIME - 1;
        assert!(call!(b, next)["packet"].is_string());
        now = LIFETIME;
        assert!(call!(b, next)["packet"].is_null());
    }
}
