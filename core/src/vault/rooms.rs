//! Invite-only rooms. Relay capabilities, invite secrets and member signing keys
//! live only in the encrypted local snapshot. Exported archives contain chat data.
use super::*;
use sha2::Digest as _;
use std::collections::BTreeMap;
const INVALID_ROOM: &str = "Check the private group invitation and Wi-Fi host.";
const INVALID_EVENT: &str = "Could not authenticate this group update. Check the invitation.";
const ROOM_LIMIT: &str = "Group storage is full. Back up chats before starting another group.";
const MARKER: &[u8] = b"CCG1";
pub(super) type Rooms = BTreeMap<String, Room>;
pub(super) type Archives = BTreeMap<String, Archive>;

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Archive {
    name: String,
    messages: Vec<Line>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Line {
    id: String,
    author: String,
    text: String,
    at: u64,
    reactions: BTreeMap<String, String>,
}
impl Drop for Line {
    fn drop(&mut self) {
        self.text.zeroize();
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Invite {
    secret: [u8; 32],
    name: String,
    admin: String,
    ttl: i64,
    idle: i64,
}
impl Drop for Invite {
    fn drop(&mut self) {
        self.secret.zeroize();
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Room {
    invite: Invite,
    host: String,
    bearer: String,
    signing: Vec<u8>,
    handle: String,
    #[serde(default)]
    pinned: bool,
    pins: BTreeMap<String, String>,
    sequence: u64,
    received: BTreeMap<String, u64>,
    pending: Vec<String>,
}
impl Drop for Room {
    fn drop(&mut self) {
        self.signing.zeroize();
        self.bearer.zeroize();
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    author: String,
    seq: u64,
    id: String,
    text: String,
    target: String,
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Update {
    Create {
        name: String,
        host: String,
        ttl: i64,
        idle: i64,
        password: String,
        key_file: String,
    },
    Join {
        invite: String,
        host: String,
    },
    Pin {
        id: String,
        pinned: bool,
    },
    Write {
        id: String,
        text: String,
    },
    React {
        id: String,
        target: String,
        emoji: String,
    },
    Ingest {
        id: String,
        packet: String,
    },
    Sent {
        id: String,
        packet: String,
    },
}
fn is_digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn random_hex() -> Result<String> {
    Ok(format!(
        "{:x}",
        Sha3_256::digest(random()?.random::<[u8; 32]>())
    ))
}
fn address_for(token: &str) -> String {
    use std::fmt::Write;
    let mut output = String::with_capacity(64);
    for byte in sha2::Sha256::digest(token.as_bytes()) {
        write!(&mut output, "{byte:02x}").expect("write to string");
    }
    output
}
impl Invite {
    fn derive(&self, context: &[u8]) -> Result<[u8; 32]> {
        let mut output = [0; 32];
        hkdf::Hkdf::<sha2::Sha256>::new(Some(self.admin.as_bytes()), &self.secret)
            .expand(context, &mut output)
            .map_err(|_| FAILED)?;
        Ok(output)
    }
    fn id(&self) -> Result<String> {
        Ok(format!(
            "{:x}",
            Sha3_256::digest(self.derive(b"CrypChat/room/v1")?)
        ))
    }
    fn alias(&self, name: &str) -> Result<String> {
        Ok(format!(
            "{:x}",
            Sha3_256::digest(self.derive(format!("CrypChat/alias/{name}").as_bytes())?)
        ))
    }
    fn key(&self) -> Result<Zeroizing<[u8; 32]>> {
        self.derive(b"CrypChat/room-data/v1").map(Zeroizing::new)
    }
    fn validate(&self) -> Result<()> {
        if !is_digest(&self.admin)
            || self.name.trim().is_empty()
            || self.name.chars().count() > 40
            || self.name.chars().any(char::is_control)
            || !matches!(self.ttl, 3600 | 86400 | 604800 | 1296000 | 2592000)
            || !matches!(self.idle, 86400 | 604800 | 1296000 | 2592000 | 7776000)
        {
            return Err(INVALID_ROOM);
        }
        Ok(())
    }
}
impl Room {
    fn owner(&self) -> bool {
        address_for(&self.bearer) == self.invite.admin
    }
    fn seal(&self, event: &Event) -> Result<String> {
        let private = PrivateKey::deserialize(&self.signing).map_err(|_| FAILED)?;
        let plain = Zeroizing::new(serde_json::to_vec(event).map_err(|_| FAILED)?);
        let signature = private
            .calculate_signature(&plain, &mut random()?)
            .map_err(|_| FAILED)?;
        let signed = Zeroizing::new(
            [
                private
                    .public_key()
                    .map_err(|_| FAILED)?
                    .serialize()
                    .as_ref(),
                signature.as_ref(),
                plain.as_slice(),
            ]
            .concat(),
        );
        let head = format!("ccg1.{}", self.invite.alias(&event.author)?);
        let body = Vault::encrypt_with(
            &*self.invite.key()?,
            &[0; SALT],
            &signed,
            MARKER,
            head.as_bytes(),
        )?;
        Ok(head + &body)
    }
    fn read(&mut self, packet: &str) -> Result<Event> {
        if !packet.is_ascii()
            || !packet.starts_with("ccg1.")
            || !(128..=32768).contains(&packet.len())
        {
            return Err(INVALID_EVENT);
        }
        let (head, body) = packet.split_at(69);
        let bytes = decode(body).map_err(|_| INVALID_EVENT)?;
        let signed = Vault::decrypt_with(
            &*self.invite.key()?,
            &[0; SALT],
            &bytes,
            MARKER,
            head.as_bytes(),
        )
        .map_err(|_| INVALID_EVENT)?;
        if signed.len() <= 97 {
            return Err(INVALID_EVENT);
        }
        let (key, rest) = signed.split_at(33);
        let (signature, plain) = rest.split_at(64);
        if !PublicKey::deserialize(key)
            .map_err(|_| INVALID_EVENT)?
            .verify_signature(plain, signature)
        {
            return Err(INVALID_EVENT);
        }
        let event: Event = serde_json::from_slice(plain).map_err(|_| INVALID_EVENT)?;
        if !valid_handle(&event.author)
            || event.author == self.handle
            || self.invite.alias(&event.author)? != head[5..]
            || !is_digest(&event.id)
            || event.seq == 0
        {
            return Err(INVALID_EVENT);
        }
        let pin = B64.encode(key);
        if self.pins.len() >= 64 && !self.pins.contains_key(&event.author) {
            return Err(ROOM_LIMIT);
        }
        if self
            .pins
            .entry(event.author.clone())
            .or_insert_with(|| pin.clone())
            != &pin
        {
            return Err(INVALID_EVENT);
        }
        Ok(event)
    }
}

impl Archive {
    fn apply(&mut self, event: Event, now: u64) -> Result<()> {
        if event.target.is_empty() {
            if event.text.trim().is_empty() || event.text.len() > 2048 {
                return Err("Enter a group message up to 2048 bytes.");
            }
            if self.messages.len() >= 5000 {
                return Err(ROOM_LIMIT);
            }
            if !self.messages.iter().any(|m| m.id == event.id) {
                self.messages.push(Line {
                    id: event.id,
                    author: event.author,
                    text: event.text,
                    at: now,
                    reactions: BTreeMap::new(),
                });
            }
        } else {
            if !is_digest(&event.target) || !REACTIONS.contains(&event.text.as_str()) {
                return Err(INVALID_EVENT);
            }
            // A newly invited member may never have received the original.
            if let Some(line) = self.messages.iter_mut().find(|m| m.id == event.target) {
                if event.text.is_empty() {
                    line.reactions.remove(&event.author);
                } else {
                    line.reactions.insert(event.author, event.text);
                }
            }
        }
        Ok(())
    }
}

impl Vault {
    pub(super) fn merge_groups(&self, incoming: Archives) -> Result<(Archives, usize)> {
        let mut all = self.archives.clone();
        let mut added = 0;
        for (id, archive) in incoming {
            let dest = all.entry(id).or_insert_with(|| Archive {
                name: archive.name.clone(),
                messages: vec![],
            });
            let mut ids: std::collections::HashSet<_> =
                dest.messages.iter().map(|m| m.id.clone()).collect();
            for line in archive.messages {
                if ids.insert(line.id.clone()) {
                    dest.messages.push(line);
                    added += 1;
                }
            }
            if dest.messages.len() > 5000 || all.len() > 64 {
                return Err(ROOM_LIMIT);
            }
        }
        Ok((all, added))
    }
    pub fn room_view(&self, id: &str) -> Result<Value> {
        let pinned = |key: &str| self.rooms.get(key).is_some_and(|room| room.pinned);
        let mut ordered: Vec<_> = self.archives.iter().collect();
        ordered.sort_by_key(|(key, archive)| {
            std::cmp::Reverse((pinned(key), archive.messages.last().map_or(0, |m| m.at)))
        });
        let list:Vec<_>=ordered.into_iter().map(|(key,a)|json!({"id":key,"name":a.name,"joined":self.rooms.contains_key(key),"pinned":pinned(key)})).collect();
        let mut out = json!({"list":list});
        if id.is_empty() {
            return Ok(out);
        }
        let archive = self.archives.get(id).ok_or(INVALID_ROOM)?;
        out["id"] = json!(id);
        out["archive"] = json!(archive);
        if let Some(r) = self.rooms.get(id) {
            out["pinned"] = json!(r.pinned);
            let i = &r.invite;
            out["network"] = json!({"bearer":r.bearer,"host":r.host,"handle":r.handle,"pending":r.pending.first(),
                "register":{"op":"room","room":id,"admin":i.admin,"alias":i.alias(&r.handle)?,"ttl":i.ttl,"idle":i.idle}});
            if r.owner() {
                out["invite"] = json!(format!(
                    "group1.{}|{}",
                    B64.encode(
                        Zeroizing::new(serde_json::to_vec(i).map_err(|_| FAILED)?).as_slice()
                    ),
                    r.host
                ));
            }
        }
        Ok(out)
    }
    fn add_room(&mut self, invite: Invite, host: String, bearer: String) -> Result<String> {
        invite.validate()?;
        if !host.is_ascii()
            || host.len() > 2300
            || host.split('|').count() != 2
            || !host.starts_with("https://")
        {
            return Err(INVALID_ROOM);
        }
        let id = invite.id()?;
        if self.rooms.contains_key(&id) {
            return Ok(id);
        }
        if self.rooms.len() >= 16 || self.archives.len() >= 64 {
            return Err(ROOM_LIMIT);
        }
        self.archives.entry(id.clone()).or_insert_with(|| Archive {
            name: invite.name.clone(),
            messages: vec![],
        });
        self.rooms.insert(
            id.clone(),
            Room {
                invite,
                host,
                bearer,
                signing: KeyPair::generate(&mut random()?).private_key.serialize(),
                handle: self.username.clone(),
                pinned: false,
                pins: BTreeMap::new(),
                sequence: 0,
                received: BTreeMap::new(),
                pending: vec![],
            },
        );
        Ok(id)
    }
    fn apply_room(&mut self, action: Update, now: u64) -> Result<String> {
        let id = match &action {
            Update::Create { .. } | Update::Join { .. } => String::new(),
            Update::Pin { id, .. }
            | Update::Write { id, .. }
            | Update::React { id, .. }
            | Update::Sent { id, .. }
            | Update::Ingest { id, .. } => id.clone(),
        };
        match action {
            Update::Pin { pinned, .. } => {
                self.rooms.get_mut(&id).ok_or(INVALID_ROOM)?.pinned = pinned;
            }
            Update::Create {
                name,
                host,
                ttl,
                idle,
                password,
                key_file,
            } => {
                self.reauthenticate(&key_file, &Zeroizing::new(password))?;
                let bearer = random_hex()?;
                let admin = address_for(&bearer);
                return self.add_room(
                    Invite {
                        secret: random()?.random(),
                        name: name.trim().to_string(),
                        admin,
                        ttl,
                        idle,
                    },
                    host,
                    bearer,
                );
            }
            Update::Join { invite, host } => {
                let raw =
                    Zeroizing::new(decode(invite.strip_prefix("group1.").ok_or(INVALID_ROOM)?)?);
                return self.add_room(
                    serde_json::from_slice(&raw).map_err(|_| INVALID_ROOM)?,
                    host,
                    random_hex()?,
                );
            }
            Update::Sent { packet, .. } => {
                let r = self.rooms.get_mut(&id).ok_or(INVALID_ROOM)?;
                if r.pending.first() == Some(&packet) {
                    r.pending.remove(0);
                }
            }
            Update::Ingest { packet, .. } => {
                let r = self.rooms.get_mut(&id).ok_or(INVALID_ROOM)?;
                let event = r.read(&packet)?;
                let seq = r.received.entry(event.author.clone()).or_default();
                if event.seq > *seq {
                    *seq = event.seq;
                    self.archives
                        .get_mut(&id)
                        .ok_or(INVALID_ROOM)?
                        .apply(event, now)?;
                }
            }
            update => {
                let (text, target) = match update {
                    Update::Write { text, .. } => (text, String::new()),
                    Update::React { emoji, target, .. } if !target.is_empty() => (emoji, target),
                    _ => return Err(INVALID_EVENT),
                };
                let r = self.rooms.get_mut(&id).ok_or(INVALID_ROOM)?;
                if r.pending.len() >= 32 {
                    return Err("Reconnect to send pending group messages first.");
                }
                r.sequence = r.sequence.checked_add(1).ok_or(ROOM_LIMIT)?;
                let event = Event {
                    author: r.handle.clone(),
                    seq: r.sequence,
                    id: random_hex()?,
                    text,
                    target,
                };
                let packet = r.seal(&event)?;
                self.archives
                    .get_mut(&id)
                    .ok_or(INVALID_ROOM)?
                    .apply(event, now)?;
                r.pending.push(packet);
            }
        }
        Ok(id)
    }
    pub fn room_change(&mut self, data: &str, now: u64) -> Result<Value> {
        if data.len() > 40000 {
            return Err(INVALID_ROOM);
        }
        let update = serde_json::from_str(data).map_err(|_| INVALID_ROOM)?;
        let previous = (self.rooms.clone(), self.archives.clone());
        let result = self.apply_room(update, now).and_then(|id| {
            let mut output = self.room_view(&id)?;
            output["blob"] = json!(self.seal(&self.messages, &self.threads)?);
            Ok(output)
        });
        if result.is_err() {
            (self.rooms, self.archives) = previous;
        }
        result
    }
}
