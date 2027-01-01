//! Password-encrypted local history. No live Signal state enters a snapshot.
use super::*;
mod rooms;
use aes_gcm_siv::{
    Aes256GcmSiv, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use argon2::{Algorithm, Argon2, Params, Version};
use rooms::{Archives, Rooms};
use serde_json::{Value, json};
use zeroize::Zeroize;

const LOCKED: &str = "Check your password, login key and encrypted file.";
const FAILED: &str = "Could not protect this chat. Lock the app and try again.";
const INVALID: &str = "This action is unavailable. Select an existing message in this chat.";
const LIMIT: &str = "Local history is full. Delete older messages before continuing.";
const DRAW_ERROR: &str = "Draw a line or shape in the pad to continue.";
const MAX_POINTS: usize = 1800;
const MAX_ENROLLMENT_BYTES: usize = 65536;
const MAX_BYTES: usize = 8 * 1024 * 1024;
const TYPING_TTL_MS: u64 = 4500;
const EDIT_WINDOW_MS: u64 = 15 * 60 * 1000;
const UNSEND_WINDOW_MS: u64 = 24 * 60 * 60 * 1000;
const HISTORY: &[u8] = b"CCH6";
const CHATS: &[u8] = b"CCT4";
const EXTRA_CHATS: &[u8] = b"CCT5";
const BACKUP: &str = "crypchat-chats-1.0.";
const EXTRA_BACKUP: &str = "crypchat-chats-code-1.0.";
const EXTRA_ERROR: &str = "Check the separate backup code and file for this account.";
const FILE_PREFIX: &str = "crypchat-login-1.0.";
const WRAP: &[u8] = b"CCK6";
const SECRET_LEN: usize = 64;
const VAULT_PASSES: u32 = 3;
const FILE_PASSES: u32 = 6;
const WRONG_BACKUP: &str = "Choose an intact chat backup from this account.";
const KEY_ERROR: &str = "Choose the correct private login key file for this profile.";
const SALT: usize = 16;
const NONCE: usize = 12;
const HEADER: usize = WRAP.len() + SALT + NONCE;
const REACTIONS: &[&str] = &[
    "", "❤️", "😂", "😮", "😢", "😡", "👍", "🔥", "👏", "🎉", "😍", "🙏", "👀",
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Signup<'a> {
    handle: &'a str,
    password: String,
    drawing: Drawing,
}

// Both clients use a 500 × 220 pad and milliseconds since the first point.
#[derive(Deserialize)]
#[serde(transparent)]
struct Drawing(Vec<Vec<[u32; 3]>>);

impl Drop for Drawing {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl Drawing {
    // Rasterize on the same logical grid on both platforms. Only the drawing
    // pad contributes pixels. Inclusive endpoints map to the last row/column.
    fn trace(pixels: &mut [u8], from: [u32; 3], to: [u32; 3]) {
        let steps = from[0].abs_diff(to[0]).max(from[1].abs_diff(to[1])).max(1);
        for i in 0..=steps {
            let coord = |axis: usize| (from[axis] * (steps - i) + to[axis] * i + steps / 2) / steps;
            let index = (coord(1).min(219) * 500 + coord(0).min(499)) as usize;
            pixels[index / 8] |= 1 << (index % 8);
        }
    }

    // This domain and the fresh secret are independent of the Signal identity.
    fn login_secret(&self, handle: &str, random: &[u8; 64]) -> Result<Zeroizing<[u8; 64]>> {
        if self.0.iter().map(Vec::len).sum::<usize>() > MAX_POINTS {
            return Err(DRAW_ERROR);
        }
        let mut pixels = Zeroizing::new(vec![0u8; 500 * 220 / 8]);
        let mut hash = sha3::Sha3_512::new()
            .chain_update(b"CrypChat/1.0/login-key")
            .chain_update((handle.len() as u32).to_be_bytes())
            .chain_update(handle.as_bytes())
            .chain_update((self.0.len() as u32).to_be_bytes());
        let mut last_time = 0;
        let mut moved = false;
        for stroke in &self.0 {
            if stroke.is_empty() {
                return Err(DRAW_ERROR);
            }
            hash.update((stroke.len() as u32).to_be_bytes());
            let mut previous: Option<[u32; 3]> = None;
            for &[x, y, time] in stroke {
                if x > 500 || y > 220 || time < last_time {
                    return Err(DRAW_ERROR);
                }
                Self::trace(&mut pixels, previous.unwrap_or([x, y, time]), [x, y, time]);
                last_time = time;
                for value in [x, y, time] {
                    hash.update(value.to_be_bytes());
                }
                if let Some([px, py, pt]) = previous {
                    let dx = i64::from(x) - i64::from(px);
                    let dy = i64::from(y) - i64::from(py);
                    moved |= dx != 0 || dy != 0;
                    // Coalesced samples can share a millisecond. Use integer pad units/s.
                    let elapsed = i64::from((time - pt).max(1));
                    for delta in [dx, dy] {
                        hash.update((delta * 1000 / elapsed).to_be_bytes());
                    }
                }
                previous = Some([x, y, time]);
            }
        }
        if !moved {
            return Err(DRAW_ERROR);
        }
        hash.update(pixels.as_slice());
        hash.update(random);
        Ok(Zeroizing::new(hash.finalize().into()))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login<'a> {
    handle: &'a str,
    password: String,
    #[serde(default)]
    blob: Option<&'a str>,
    #[serde(default)]
    key_file: Option<&'a str>,
    backup_code: Option<&'a str>,
}

pub struct Vault {
    rooms: Rooms,
    archives: Archives,
    key: Zeroizing<[u8; 32]>,
    salt: [u8; SALT],
    pub username: String,
    messages: Vec<Entry>,
    threads: Threads,
}

type Threads = std::collections::BTreeMap<String, Thread>;

#[derive(Default, Serialize, Deserialize, Clone)]
struct Thread {
    contact: String,
    pinned: bool,
    blocked: bool,
    #[serde(default)]
    group: String,
}

#[derive(Deserialize)]
struct History {
    #[serde(default)]
    rooms: Rooms,
    #[serde(default)]
    archives: Archives,
    #[serde(default)]
    username: String,
    messages: Vec<Entry>,
    threads: Threads,
}

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    thread: String,
    contact: String,
    id: String,
    mine: bool,
    text: String,
    at: u64,
    quote: String,
    forwarded: bool,
    edited: bool,
    own: String,
    other: String,
    #[serde(default)]
    receipt: Receipt,
}

// Entries are cloned during transactional changes. Clear each owned copy when
// it is replaced, deleted, discarded after a failed commit or dropped on lock.
impl Drop for Entry {
    fn drop(&mut self) {
        self.text.zeroize();
        self.contact.zeroize();
        self.quote.zeroize();
        self.own.zeroize();
        self.other.zeroize();
    }
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, PartialOrd)]
#[serde(rename_all = "lowercase")]
enum Receipt {
    #[default]
    Pending,
    Delivered,
    Seen,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    Profile {
        username: String,
    },
    Typing {
        active: bool,
        at: u64,
    },
    Write {
        text: String,
        #[serde(default)]
        id: String,
        #[serde(default)]
        quote: String,
        #[serde(default)]
        forwarded: bool,
    },
    Edit {
        id: String,
        text: String,
    },
    React {
        id: String,
        emoji: String,
    },
    Unsend {
        id: String,
    },
    Receipt {
        id: String,
        status: Receipt,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Post {
    contact: String,
    event: Action,
}

pub(super) fn valid_handle(handle: &str) -> bool {
    (3..=24).contains(&handle.len())
        && handle.starts_with(|c: char| c.is_ascii_lowercase())
        && handle
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

fn valid_id(id: &str) -> bool {
    id.len() == 22 && B64.decode(id).is_ok_and(|v| v.len() == 16)
}

fn check_password(value: &str, handle: &str) -> Result<()> {
    if !(16..=128).contains(&value.chars().count()) {
        return Err("Use 16 to 128 characters for your password.");
    }
    if !value.chars().any(char::is_uppercase)
        || !value.chars().any(char::is_lowercase)
        || !value.chars().any(|c| c.is_ascii_digit())
        || !value
            .chars()
            .any(|c| !c.is_alphanumeric() && !c.is_whitespace() && !c.is_control())
    {
        return Err("Include uppercase and lowercase letters, a digit and a symbol.");
    }
    if u8::from(zxcvbn::zxcvbn(value, &[handle, "crypchat"]).score()) < 4 {
        return Err(
            "This password is easy to guess. Try several unrelated words or a password manager.",
        );
    }
    Ok(())
}

impl Vault {
    fn derive(password: &str, salt: &[u8], secret: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
        Self::derive_with_passes(password, salt, secret, VAULT_PASSES)
    }

    fn derive_with_passes(
        password: &str,
        salt: &[u8],
        secret: &[u8],
        passes: u32,
    ) -> Result<Zeroizing<[u8; 32]>> {
        let mut key = Zeroizing::new([0; 32]);
        let params = Params::new(64 * 1024, passes, 4, Some(32)).map_err(|_| FAILED)?;
        Argon2::new_with_secret(secret, Algorithm::Argon2id, Version::V0x13, params)
            .map_err(|_| FAILED)?
            .hash_password_into(password.as_bytes(), salt, &mut *key)
            .map_err(|_| FAILED)?;
        Ok(key)
    }

    // A public lookup ID, authenticated as associated data on the key file.
    fn slot(secret: &[u8]) -> String {
        use sha2::{Digest as _, Sha256};
        let digest = Sha256::new()
            .chain_update(b"CrypChat/local/")
            .chain_update(FILE_PREFIX)
            .chain_update(secret)
            .finalize();
        use std::fmt::Write;
        let mut slot = String::with_capacity(64);
        for byte in digest {
            write!(&mut slot, "{byte:02x}").expect("writing into a String");
        }
        slot
    }

    fn new_account(
        username: &str,
        password: &str,
        secret: &[u8],
        salt: [u8; SALT],
    ) -> Result<Self> {
        if !valid_handle(username) || secret.len() != SECRET_LEN {
            return Err(KEY_ERROR);
        }
        Ok(Self {
            key: Self::derive(password, &salt, secret)?,
            salt,
            username: username.to_owned(),
            messages: vec![],
            threads: Threads::new(),
            rooms: Rooms::new(),
            archives: Archives::new(),
        })
    }

    // Only the password-encrypted file contains the drawing-derived secret.
    // The account salt stays stable when the wrapping salt changes on export.
    fn portable_key(&self, secret: &[u8], password: &str) -> Result<Value> {
        let slot = Self::slot(secret);
        let mut raw = Zeroizing::new(Vec::with_capacity(SECRET_LEN + SALT + 24));
        raw.extend_from_slice(secret);
        raw.extend_from_slice(&self.salt);
        raw.extend_from_slice(self.username.as_bytes());
        let mut salt = [0; SALT];
        OsRng.try_fill_bytes(&mut salt).map_err(|_| NO_RANDOM)?;
        let key = Self::derive_with_passes(password, &salt, &[], FILE_PASSES)?;
        let aad = [WRAP, slot.as_bytes()].concat();
        let sealed = Self::encrypt_with(&key, &salt, &raw, WRAP, &aad)?;
        Ok(json!({"file":format!("{FILE_PREFIX}{slot}.{sealed}")}))
    }

    fn unlock_file(file: &str, password: &str) -> Result<(Self, Zeroizing<Vec<u8>>)> {
        if file.len() > 512 || !(16..=128).contains(&password.chars().count()) {
            return Err(KEY_ERROR);
        }
        let (slot, encoded) = file
            .strip_prefix(FILE_PREFIX)
            .and_then(|s| s.split_once('.'))
            .ok_or(KEY_ERROR)?;
        if slot.len() != 64 || !slot.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(KEY_ERROR);
        }
        let bytes = B64.decode(encoded).map_err(|_| KEY_ERROR)?;
        if !(HEADER + 16 + SECRET_LEN + SALT + 3..=HEADER + 16 + SECRET_LEN + SALT + 24)
            .contains(&bytes.len())
            || !bytes.starts_with(WRAP)
        {
            return Err(KEY_ERROR);
        }
        let salt = &bytes[WRAP.len()..HEADER - NONCE];
        let key = Self::derive_with_passes(password, salt, &[], FILE_PASSES)?;
        let aad = [WRAP, slot.as_bytes()].concat();
        let raw = Self::decrypt_with(&key, salt, &bytes, WRAP, &aad)?;
        let (secret, metadata) = raw.split_at(SECRET_LEN);
        if Self::slot(secret) != slot {
            return Err(KEY_ERROR);
        }
        let (account_salt, name) = metadata.split_at(SALT);
        let name = std::str::from_utf8(name).map_err(|_| KEY_ERROR)?;
        let vault = Self::new_account(
            name,
            password,
            secret,
            account_salt.try_into().map_err(|_| KEY_ERROR)?,
        )?;
        Ok((vault, Zeroizing::new(secret.to_vec())))
    }

    pub fn provision(data: &str) -> Result<(Self, Value)> {
        if data.len() > MAX_ENROLLMENT_BYTES {
            return Err(DRAW_ERROR);
        }
        let signup: Signup = serde_json::from_str(data).map_err(|_| DRAW_ERROR)?;
        if !valid_handle(signup.handle) {
            return Err("Use 3–24 lowercase letters, numbers or underscores. Start with a letter.");
        }
        let password = Zeroizing::new(signup.password);
        check_password(&password, signup.handle)?;
        let mut random = Zeroizing::new([0u8; SECRET_LEN]);
        let mut salt = [0; SALT];
        OsRng.try_fill_bytes(&mut *random).map_err(|_| NO_RANDOM)?;
        OsRng.try_fill_bytes(&mut salt).map_err(|_| NO_RANDOM)?;
        let secret = signup.drawing.login_secret(signup.handle, &random)?;
        let vault = Self::new_account(signup.handle, &password, secret.as_slice(), salt)?;
        let mut result = vault.view()?;
        result["file"] = vault.portable_key(secret.as_slice(), &password)?["file"].take();
        Ok((vault, result))
    }

    pub fn profile(data: &str) -> Result<Self> {
        if data.len() > MAX_BYTES * 2 {
            return Err(LOCKED);
        }
        let login: Login = serde_json::from_str(data).map_err(|_| LOCKED)?;
        if !login.handle.is_empty() || login.backup_code.is_some() {
            return Err(LOCKED);
        }
        let (mut vault, _) = Self::unlock_file(
            login.key_file.ok_or(KEY_ERROR)?,
            &Zeroizing::new(login.password),
        )?;
        if let Some(blob) = login.blob {
            let bytes = B64.decode(blob).map_err(|_| LOCKED)?;
            let plain = vault.decrypt(&bytes, HISTORY, HISTORY)?;
            let history: History = serde_json::from_slice(&plain).map_err(|_| LOCKED)?;
            if !valid_handle(&history.username) {
                return Err(LOCKED);
            }
            vault.username = history.username;
            vault.messages = history.messages;
            vault.threads = history.threads;
            vault.rooms = history.rooms;
            vault.archives = history.archives;
        }
        Ok(vault)
    }

    fn reauthenticate(&self, supplied: &str, password: &str) -> Result<Zeroizing<Vec<u8>>> {
        let (candidate, secret) = Self::unlock_file(supplied, password)?;
        // Require the supplied credentials to open a fresh proof for this exact vault.
        let proof = self.encrypt(&[], HISTORY, HISTORY)?;
        candidate.decrypt(&B64.decode(proof).map_err(|_| FAILED)?, HISTORY, HISTORY)?;
        Ok(secret)
    }

    pub fn settings(&mut self, data: &str, action: &str) -> Result<Value> {
        if data.len() > 2048 {
            return Err(INVALID);
        }
        let login: Login = serde_json::from_str(data).map_err(|_| LOCKED)?;
        let password = Zeroizing::new(login.password);
        let supplied = login.key_file.ok_or(KEY_ERROR)?;
        let file = self.reauthenticate(supplied, &password)?;
        if action == "new_backup_code" {
            use std::fmt::Write;
            let mut bytes = Zeroizing::new([0u8; 32]);
            OsRng.try_fill_bytes(&mut *bytes).map_err(|_| NO_RANDOM)?;
            let mut text = String::with_capacity(71);
            for (index, byte) in bytes.iter().enumerate() {
                if index > 0 && index % 4 == 0 {
                    text.push('-');
                }
                write!(&mut text, "{byte:02X}").map_err(|_| FAILED)?;
            }
            return Ok(json!({"backup_code":text}));
        }
        if action == "verify_removal" {
            if login.handle != self.username {
                return Err(LOCKED);
            }
            // The client can now remove only the authenticated local record.
            return Ok(json!({"verified":true}));
        }
        if action == "portable_key" {
            return self.portable_key(&file, &password);
        }
        if action == "backup" {
            let plain = Zeroizing::new(
                if self.archives.is_empty() {
                    serde_json::to_vec(&self.messages)
                } else {
                    serde_json::to_vec(&(&self.messages, &self.archives))
                }
                .map_err(|_| FAILED)?,
            );
            if let Some(code) = login.backup_code {
                let key = self.extra_backup_key(code)?;
                let sealed =
                    Self::encrypt_with(&key, &self.salt, &plain, EXTRA_CHATS, EXTRA_CHATS)?;
                return Ok(json!({"file":format!("{EXTRA_BACKUP}{sealed}")}));
            }
            let sealed = self.encrypt(&plain, CHATS, CHATS)?;
            return Ok(json!({"file":format!("{BACKUP}{sealed}")}));
        }
        if action != "rename" || !valid_handle(login.handle) {
            return Err("Use 3–24 lowercase letters, numbers or underscores. Start with a letter.");
        }
        let previous = std::mem::replace(&mut self.username, login.handle.to_owned());
        let result = self.view();
        if result.is_err() {
            self.username = previous;
        }
        result
    }

    fn seal(&self, messages: &[Entry], threads: &Threads) -> Result<String> {
        #[derive(Serialize)]
        struct Snapshot<'a> {
            rooms: &'a Rooms,
            archives: &'a Archives,
            username: &'a str,
            messages: &'a [Entry],
            threads: &'a Threads,
        }
        let plain = Zeroizing::new(
            serde_json::to_vec(&Snapshot {
                rooms: &self.rooms,
                archives: &self.archives,
                username: &self.username,
                messages,
                threads,
            })
            .map_err(|_| FAILED)?,
        );
        self.encrypt(&plain, HISTORY, HISTORY)
    }

    fn decrypt(&self, bytes: &[u8], marker: &[u8], aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
        let key = self.data_key(marker)?;
        Self::decrypt_with(&key, &self.salt, bytes, marker, aad)
    }

    fn decrypt_with(
        key: &[u8; 32],
        salt: &[u8],
        bytes: &[u8],
        marker: &[u8],
        aad: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>> {
        if bytes.len() < HEADER + 16
            || bytes.len() > MAX_BYTES + HEADER + 16
            || !bytes.starts_with(marker)
            || &bytes[marker.len()..HEADER - NONCE] != salt
        {
            return Err(LOCKED);
        }
        let nonce: [u8; NONCE] = bytes[HEADER - NONCE..HEADER]
            .try_into()
            .map_err(|_| LOCKED)?;
        Aes256GcmSiv::new(key.into())
            .decrypt(
                &Nonce::from(nonce),
                Payload {
                    msg: &bytes[HEADER..],
                    aad,
                },
            )
            .map(Zeroizing::new)
            .map_err(|_| LOCKED)
    }

    fn encrypt(&self, plain: &[u8], marker: &[u8], aad: &[u8]) -> Result<String> {
        let key = self.data_key(marker)?;
        Self::encrypt_with(&key, &self.salt, plain, marker, aad)
    }

    fn data_key(&self, marker: &[u8]) -> Result<Zeroizing<[u8; 32]>> {
        let purpose: &[u8] = match marker {
            HISTORY => b"CrypChat/1.0/local-history",
            CHATS => b"CrypChat/1.0/chat-backup",
            _ => return Err(FAILED),
        };
        let mut output = Zeroizing::new([0u8; 32]);
        hkdf::Hkdf::<sha2::Sha256>::new(Some(&self.salt), self.key.as_slice())
            .expand(purpose, output.as_mut_slice())
            .map_err(|_| FAILED)?;
        Ok(output)
    }

    fn encrypt_with(
        key: &[u8; 32],
        salt: &[u8; SALT],
        plain: &[u8],
        marker: &[u8],
        aad: &[u8],
    ) -> Result<String> {
        if plain.len() > MAX_BYTES {
            return Err(LIMIT);
        }
        let mut nonce = [0; NONCE];
        OsRng.try_fill_bytes(&mut nonce).map_err(|_| NO_RANDOM)?;
        let encrypted = Aes256GcmSiv::new(key.into())
            .encrypt(&Nonce::from(nonce), Payload { msg: plain, aad })
            .map_err(|_| FAILED)?;
        Ok(B64.encode([marker, salt, &nonce, &encrypted].concat()))
    }
    // The optional export secret is supplied only when creating or restoring a coded backup.
    fn extra_backup_key(&self, text: &str) -> Result<Zeroizing<[u8; 32]>> {
        if text.len() > 96 {
            return Err(EXTRA_ERROR);
        }
        let mut digits = text.bytes().filter(|c| !matches!(c, b' ' | b'-'));
        let mut code = Zeroizing::new([0u8; 32]);
        for byte in code.iter_mut() {
            let mut digit = || {
                digits
                    .next()
                    .and_then(|c| (c as char).to_digit(16))
                    .ok_or(EXTRA_ERROR)
            };
            *byte = ((digit()? << 4) | digit()?) as u8;
        }
        if digits.next().is_some() {
            return Err(EXTRA_ERROR);
        }
        let base = self.data_key(CHATS)?;
        let mut key = Zeroizing::new([0u8; 32]);
        hkdf::Hkdf::<sha2::Sha256>::new(Some(code.as_slice()), base.as_slice())
            .expand(b"CrypChat/1.0/chat-backup/extra", key.as_mut_slice())
            .map_err(|_| FAILED)?;
        Ok(key)
    }

    pub fn restore(&mut self, data: &str) -> Result<Value> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Import<'a> {
            file: &'a str,
            password: String,
            key_file: &'a str,
            backup_code: Option<&'a str>,
        }
        if data.len() > MAX_BYTES * 2 {
            return Err(WRONG_BACKUP);
        }
        let Import {
            file,
            password,
            key_file,
            backup_code,
        } = serde_json::from_str(data).map_err(|_| WRONG_BACKUP)?;
        self.reauthenticate(key_file, &Zeroizing::new(password))?;
        let (encoded, marker) = if let Some(body) = file.strip_prefix(EXTRA_BACKUP) {
            (body, EXTRA_CHATS)
        } else {
            (file.strip_prefix(BACKUP).ok_or(WRONG_BACKUP)?, CHATS)
        };
        let bytes = B64.decode(encoded).map_err(|_| WRONG_BACKUP)?;
        let plain = if marker == EXTRA_CHATS {
            let key = self.extra_backup_key(backup_code.ok_or(EXTRA_ERROR)?)?;
            Self::decrypt_with(&key, &self.salt, &bytes, marker, marker).map_err(|_| EXTRA_ERROR)?
        } else {
            self.decrypt(&bytes, marker, marker)
                .map_err(|_| WRONG_BACKUP)?
        };
        let mut groups = Archives::new();
        let incoming: Vec<Entry> = if let Ok((messages, archived)) =
            serde_json::from_slice::<(Vec<Entry>, Archives)>(&plain)
        {
            groups = archived;
            messages
        } else {
            serde_json::from_slice(&plain).map_err(|_| WRONG_BACKUP)?
        };
        // Keep local edits, receipts, username, preferences and all live session state.
        let mut next = self.messages.clone();
        let mut ids: std::collections::HashSet<_> = next
            .iter()
            .map(|m| (m.thread.clone(), m.id.clone()))
            .collect();
        for entry in incoming {
            if ids.insert((entry.thread.clone(), entry.id.clone())) {
                if next.len() >= 10000 {
                    return Err(LIMIT);
                }
                next.push(entry);
            }
        }
        let added = next.len() - self.messages.len();
        next.sort_by_key(|m| m.at);
        let (merged, extra) = self.merge_groups(groups)?;
        let previous = std::mem::replace(&mut self.archives, merged);
        let mut result = self
            .commit(next, None)
            .inspect_err(|_| self.archives = previous)?;
        result["added"] = json!(added + extra);
        Ok(result)
    }

    pub fn view(&self) -> Result<Value> {
        Ok(
            json!({"messages":self.messages,"threads":self.threads,"username":self.username,
                  "blob":self.seal(&self.messages,&self.threads)?}),
        )
    }
    fn commit(&mut self, messages: Vec<Entry>, packet: Option<String>) -> Result<Value> {
        let blob = self.seal(&messages, &self.threads)?;
        self.messages = messages;
        Ok(json!({"blob":blob,"messages":self.messages,"threads":self.threads,"packet":packet}))
    }
    pub fn manage(&mut self, data: &str, session: Option<&Session>) -> Result<Value> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Change {
            thread: String,
            contact: String,
            op: String,
            #[serde(default)]
            group: String,
        }
        let Change {
            thread,
            contact,
            op,
            group,
        } = serde_json::from_str(data).map_err(|_| INVALID)?;
        let current = session
            .and_then(|s| s.peer.as_ref())
            .is_some_and(|p| fingerprint(&p.key) == thread);
        let known = self.messages.iter().find(|m| m.thread == thread);
        if !(contact.is_empty() || valid_handle(&contact))
            || (!current && known.is_none() && !self.threads.contains_key(&thread))
        {
            return Err(INVALID);
        }
        let mut threads = self.threads.clone();
        let flags = threads.entry(thread.clone()).or_default();
        flags.contact = known.map_or(contact, |m| m.contact.clone());
        let mut messages = self.messages.clone();
        match op.as_str() {
            "group" if group.chars().count() <= 40 && !group.chars().any(char::is_control) => {
                flags.group = group.trim().to_owned()
            }
            "pin" => flags.pinned = true,
            "unpin" => flags.pinned = false,
            "block" => flags.blocked = true,
            "unblock" => flags.blocked = false,
            "clear" => messages.retain(|m| m.thread != thread),
            _ => return Err(INVALID),
        }
        let blob = self.seal(&messages, &threads)?;
        self.threads = threads;
        self.messages = messages;
        Ok(json!({"blob":blob,"messages":self.messages,"threads":self.threads}))
    }
    pub fn forget(&mut self, data: &str) -> Result<Value> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Target {
            thread: String,
            id: String,
        }
        let target: Target = serde_json::from_str(data).map_err(|_| INVALID)?;
        let mut next = self.messages.clone();
        let pos = next
            .iter()
            .position(|m| m.thread == target.thread && m.id == target.id)
            .ok_or(INVALID)?;
        next.remove(pos);
        self.commit(next, None)
    }
    // A typing signal advances the live session only. It never seals history.
    pub async fn typing(&self, session: &mut Session, active: bool, now: u64) -> Result<Value> {
        let thread = fingerprint(&session.peer.as_ref().ok_or(BAD_INVITE)?.key);
        if self.threads.get(&thread).is_some_and(|t| t.blocked) {
            return Err(INVALID);
        }
        let event = Action::Typing { active, at: now };
        let wire = format!(
            "cce1.{}",
            serde_json::to_string(&event).map_err(|_| INVALID)?
        );
        Ok(json!({"packet":session.send(&wire, now).await?}))
    }

    pub async fn change(
        &mut self,
        session: &mut Session,
        action: &str,
        data: &str,
        now: u64,
    ) -> Result<Value> {
        let thread = fingerprint(&session.peer.as_ref().ok_or(BAD_INVITE)?.key);
        let mine = action == "post";
        let blocked = self.threads.get(&thread).is_some_and(|t| t.blocked);
        if mine && blocked {
            return Err("Unblock this contact before sending.");
        }
        let (mut event, contact) = if mine {
            let post: Post = serde_json::from_str(data).map_err(|_| INVALID)?;
            (post.event, post.contact)
        } else {
            #[derive(Deserialize)]
            #[serde(deny_unknown_fields)]
            struct Incoming {
                packet: String,
                contact: String,
            }
            let input: Incoming = serde_json::from_str(data).map_err(|_| BAD_MESSAGE)?;
            if input.packet.len() > 32768 {
                return Err(BAD_MESSAGE);
            }
            let text = Zeroizing::new(session.receive(&input.packet).await?);
            let event =
                serde_json::from_str::<Action>(text.strip_prefix("cce1.").ok_or(BAD_MESSAGE)?)
                    .map_err(|_| BAD_MESSAGE)?;
            if let Action::Typing { active, at } = event {
                let fresh = now.abs_diff(at) < TYPING_TTL_MS;
                return Ok(json!({"typing": !blocked && active && fresh}));
            }
            // Consume authenticated traffic to advance the ratchet. Drop its
            // contents without emitting a delivery or read receipt.
            if blocked {
                return self.view();
            }
            (event, input.contact)
        };
        // A relay listener can still have the invitation's name after a live rename.
        let contact = self
            .threads
            .get(&thread)
            .filter(|t| !t.contact.is_empty())
            .map(|t| t.contact.clone())
            .unwrap_or(contact);
        if !contact.is_empty() && !valid_handle(&contact) {
            return Err(INVALID);
        }
        let mut next = self.messages.clone();
        match &mut event {
            Action::Profile { username } => {
                if mine {
                    *username = self.username.clone();
                } else {
                    if !valid_handle(username) {
                        return Err(INVALID);
                    }
                    for entry in next.iter_mut().filter(|m| m.thread == thread) {
                        entry.contact = username.clone();
                    }
                    let mut threads = self.threads.clone();
                    threads.entry(thread).or_default().contact = username.clone();
                    let blob = self.seal(&next, &threads)?;
                    self.messages = next;
                    self.threads = threads;
                    return Ok(
                        json!({"messages":self.messages,"threads":self.threads,"blob":blob,"peerName":username}),
                    );
                }
            }
            Action::Typing { .. } => return Err(INVALID),
            Action::Write {
                text,
                id,
                quote,
                forwarded,
            } => {
                if mine {
                    let mut bytes = [0; 16];
                    OsRng.try_fill_bytes(&mut bytes).map_err(|_| NO_RANDOM)?;
                    *id = B64.encode(bytes);
                }
                if !valid_id(id)
                    || text.trim().is_empty()
                    || (!quote.is_empty() && !valid_id(quote))
                    || next.iter().any(|m| m.thread == thread && m.id == *id)
                {
                    return Err(INVALID);
                }
                if next.len() >= 10000 {
                    return Err(LIMIT);
                }
                next.push(Entry {
                    thread,
                    contact,
                    id: id.clone(),
                    mine,
                    text: text.clone(),
                    at: now,
                    quote: quote.clone(),
                    forwarded: *forwarded,
                    edited: false,
                    own: String::new(),
                    other: String::new(),
                    receipt: Receipt::Pending,
                });
            }
            Action::Receipt { id, status } => {
                if *status == Receipt::Pending || !valid_id(id) {
                    return Err(INVALID);
                }
                // A late receipt must never recreate a deleted message.
                if let Some(m) = next.iter_mut().find(|m| m.thread == thread && m.id == *id) {
                    if m.mine == mine {
                        return Err(INVALID);
                    }
                    if *status > m.receipt {
                        m.receipt = *status;
                    }
                } else if mine {
                    return Err(INVALID);
                }
            }
            Action::Edit { id, .. } | Action::React { id, .. } | Action::Unsend { id } => {
                let Some(index) = next.iter().position(|m| m.thread == thread && m.id == *id)
                else {
                    // Late changes to locally cleared messages cannot recreate them
                    // or prevent the next packet from being fetched.
                    if !mine && valid_id(id) {
                        return self.view();
                    }
                    return Err(INVALID);
                };
                let m = &mut next[index];
                // Only use this device's original timestamp, never a peer-supplied clock.
                let deadline = match &event {
                    Action::Edit { .. } => Some((
                        EDIT_WINDOW_MS,
                        "The 15-minute edit window has closed. Send a correction instead.",
                    )),
                    Action::Unsend { .. } => Some((
                        UNSEND_WINDOW_MS,
                        "The 24-hour unsend window has closed. You can still delete your copy.",
                    )),
                    _ => None,
                };
                if let Some((window, reason)) = deadline {
                    if m.mine != mine {
                        return Err(INVALID);
                    }
                    if now.checked_sub(m.at).is_none_or(|age| age > window) {
                        // A valid late control has consumed a ratchet step. Commit without
                        // changing the message so this packet can be acknowledged.
                        return if mine { Err(reason) } else { self.view() };
                    }
                }
                match &event {
                    Action::Edit { text, .. } if m.mine == mine && !text.trim().is_empty() => {
                        m.text.zeroize();
                        m.text = text.clone();
                        m.edited = true;
                    }
                    Action::Unsend { .. } if m.mine == mine => {
                        next.remove(index);
                    }
                    Action::React { emoji, .. } if REACTIONS.contains(&emoji.as_str()) => {
                        if mine {
                            m.own = emoji.clone()
                        } else {
                            m.other = emoji.clone()
                        }
                    }
                    _ => return Err(INVALID),
                }
            }
        }
        let packet = if mine {
            let mut wire = Zeroizing::new(Vec::with_capacity(MAX_TEXT));
            wire.extend_from_slice(b"cce1.");
            serde_json::to_writer(&mut *wire, &event).map_err(|_| INVALID)?;
            if wire.len() > MAX_TEXT {
                return Err("Shorten your message to fit the 4 KiB encrypted event limit.");
            }
            let payload = std::str::from_utf8(&wire).map_err(|_| INVALID)?;
            Some(session.send(payload, now).await?)
        } else {
            None
        };
        let mut result = self.commit(next, packet)?;
        if !mine && matches!(event, Action::Write { .. } | Action::Edit { .. }) {
            result["endsTyping"] = json!(true);
        }
        Ok(result)
    }
}

#[cfg(test)]
mod drawing_tests {
    use super::*;

    #[test]
    fn trace_includes_intermediate_pixels_and_clips_pad_edges() {
        let mut pixels = vec![0; 500 * 220 / 8];
        Drawing::trace(&mut pixels, [6, 0, 0], [10, 0, 2]);
        assert_eq!(pixels[..2], [0b11000000, 0b111]);
        Drawing::trace(&mut pixels, [500, 220, 2], [500, 220, 2]);
        assert_eq!(pixels.last(), Some(&128));
    }

    #[test]
    fn key_generation_includes_strokes_timing_username_and_fresh_randomness() {
        // Fixed inputs here isolate each parameter. Production uses OsRng.
        let path = Drawing(vec![vec![[4, 5, 0], [10, 30, 8], [50, 90, 12]]]);
        let sample = |drawing: &Drawing| drawing.login_secret("finch", &[1; 64]).unwrap();
        let expected = sample(&path);
        assert!(expected == sample(&path));
        assert!(expected != sample(&Drawing(vec![vec![[4, 5, 0], [11, 30, 8], [50, 90, 12]]])));
        assert!(expected != sample(&Drawing(vec![vec![[4, 5, 0], [10, 30, 9], [50, 90, 12]]])));
        assert!(
            expected
                != sample(&Drawing(vec![
                    vec![[4, 5, 0]],
                    vec![[10, 30, 8], [50, 90, 12]]
                ]))
        );
        assert!(expected != path.login_secret("other", &[1; 64]).unwrap());
        assert!(expected != path.login_secret("finch", &[2; 64]).unwrap());
        assert!(
            Drawing(vec![vec![[1, 1, 0], [2, 2, 0]]])
                .login_secret("finch", &[1; 64])
                .is_ok()
        );
    }
}
