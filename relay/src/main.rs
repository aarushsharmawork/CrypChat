// Private pipe only. The TLS gateway supplies the digest of the authenticated
// bearer. The raw bearer is never passed to the queue or placed in a URL.
mod inbox;
use inbox::Inbox;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    owner: String,
    body: Command,
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Command {
    Open {
        peer: String,
        idle: Option<i64>,
    },
    Room {
        room: String,
        admin: String,
        alias: String,
        ttl: i64,
        idle: i64,
    },
    Send {
        packet: String,
        ttl: Option<i64>,
    },
    Roster {},
    Approve {
        id: String,
    },
    Remove {
        id: String,
    },
    Disconnect {},
    Next {},
    Ack {
        id: String,
    },
}
fn valid(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn dispatch(db: &mut Inbox, line: &str, now: i64) -> rusqlite::Result<Value> {
    db.expire(now)?;
    if line == "sweep" {
        return Ok(json!({ "status":200 }));
    }
    let Ok(Request { owner, body }) = serde_json::from_str(line) else {
        return Ok(json!({"status":400}));
    };
    let accepted = match &body {
        Command::Open { peer, idle } => {
            valid(peer)
                && peer != &owner
                && idle.is_none_or(|s| matches!(s, 86400 | 604800 | 1296000 | 2592000 | 7776000))
        }
        Command::Ack { id } => valid(id),
        Command::Room {
            room,
            admin,
            alias,
            ttl,
            idle,
        } => {
            valid(room)
                && valid(admin)
                && valid(alias)
                && matches!(ttl, 3600 | 86400 | 604800 | 1296000 | 2592000)
                && matches!(idle, 86400 | 604800 | 1296000 | 2592000 | 7776000)
        }
        Command::Next {} | Command::Roster {} | Command::Disconnect {} => true,
        Command::Approve { id } | Command::Remove { id } => valid(id) && id != &owner,
        Command::Send { packet, ttl } => {
            ttl.is_none_or(|t| matches!(t, 3600 | 86400 | 604800 | 1296000 | 2592000))
                && (64..=32768).contains(&packet.len())
                && (packet.starts_with("ccp1.")
                    || packet.starts_with("ccm1.")
                    || packet.starts_with("ccg1."))
                && packet.as_bytes()[5..]
                    .iter()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        }
    };
    if !valid(&owner) || !accepted {
        return Ok(json!({"status":400}));
    }
    db.exchange(&owner, body, now)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut db = Inbox::new()?;
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as i64;
        let result = dispatch(&mut db, &line?, now).unwrap_or_else(|_| json!({"status":503}));
        writeln!(out, "{result}")?;
        out.flush()?;
    }
    Ok(())
}
