use super::*;
use serde_json::{Value, json};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

// The serialized result goes to the client. Wipe the intermediate response
// tree, which can contain an additional copy of every readable message.
fn clear_strings(value: &mut Value) {
    use zeroize::Zeroize;
    match value {
        Value::String(text) => text.zeroize(),
        Value::Array(items) => items.iter_mut().for_each(clear_strings),
        Value::Object(fields) => fields.values_mut().for_each(clear_strings),
        _ => {}
    }
}

#[cfg(test)]
#[test]
fn clears_transient_response_strings() {
    let mut response = json!({"messages":[{"text":"fixture"}], "file":"fixture","added":1});
    clear_strings(&mut response);
    assert_eq!(
        response,
        json!({"messages":[{"text":""}], "file":"","added":1})
    );
}

/// A prototype holds exactly one temporary private identity and one pinned contact.
#[derive(Default)]
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Device {
    session: Option<Session>,
    vault: Option<vault::Vault>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Device {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn request(&mut self, action: &str, data: &str, milliseconds: f64) -> String {
        let mut response = self
            .run(action, data, milliseconds)
            .now_or_never()
            .unwrap_or(Err(BAD_KEY))
            .unwrap_or_else(|error| json!({"error":error}));
        let output = response.to_string();
        clear_strings(&mut response);
        output
    }
}

impl Device {
    async fn run(&mut self, action: &str, data: &str, milliseconds: f64) -> Result<Value> {
        if !milliseconds.is_finite() || !(0.0..=253402300799999.0).contains(&milliseconds) {
            return Err("Check your device clock and try again.");
        }
        let now = milliseconds as u64;
        if action == "reset" {
            self.session = None;
            self.vault = None;
            return Ok(json!({}));
        }
        if action == "create_account" && self.vault.is_none() {
            let (vault, view) = vault::Vault::provision(data)?;
            self.vault = Some(vault);
            return Ok(view);
        }
        if action == "open_profile" && self.vault.is_none() {
            let vault = vault::Vault::profile(data)?;
            let view = vault.view()?;
            self.vault = Some(vault);
            return Ok(view);
        }
        if matches!(action, "room_view" | "room_change") {
            let vault = self.vault.as_mut().ok_or("Unlock your profile first.")?;
            return if action == "room_view" {
                vault.room_view(data)
            } else {
                vault.room_change(data, now)
            };
        }
        if action == "restore_chats" {
            return self
                .vault
                .as_mut()
                .ok_or("Unlock your profile first.")?
                .restore(data);
        }
        if matches!(
            action,
            "rename" | "backup" | "new_backup_code" | "portable_key" | "verify_removal"
        ) {
            let vault = self.vault.as_mut().ok_or("Unlock your history first.")?;
            let mut result = vault.settings(data, action)?;
            if action == "rename"
                && let Some(session) = self.session.as_mut()
            {
                session.invitation.username = vault.username.clone();
                let encoded =
                    B64.encode(serde_json::to_vec(&session.invitation).map_err(|_| BAD_KEY)?);
                result["invitation"] = json!(format!("cc1.{encoded}"));
            }
            return Ok(result);
        }
        if action == "manage" && data.len() <= 512 {
            return self
                .vault
                .as_mut()
                .ok_or("Unlock your history first.")?
                .manage(data, self.session.as_ref());
        }
        if action == "forget" {
            return self
                .vault
                .as_mut()
                .ok_or("Unlock your history first.")?
                .forget(data);
        }
        if action == "renew" && self.vault.is_some() {
            self.session = None;
            return Ok(json!({}));
        }
        if action == "create" && self.session.is_none() {
            let (session, invite) = Session::create(
                data,
                now,
                self.vault
                    .as_ref()
                    .map(|v| v.username.clone())
                    .unwrap_or_default(),
            )
            .await?;
            let result = json!({"invitation": invite, "fingerprint": session.local.name()});
            self.session = Some(session);
            return Ok(result);
        }
        let session = self
            .session
            .as_mut()
            .ok_or("Draw your identity to begin a session.")?;
        match action {
            "typing" if matches!(data, "start" | "stop") => {
                self.vault
                    .as_ref()
                    .ok_or("Unlock your history first.")?
                    .typing(session, data == "start", now)
                    .await
            }
            "post" | "ingest" if data.len() <= 65536 => {
                self.vault
                    .as_mut()
                    .ok_or("Unlock your history first.")?
                    .change(session, action, data, now)
                    .await
            }
            "connect" if data.len() <= 8192 && session.peer.is_none() => {
                let peer = Invitation::read(data)?;
                if address(&peer.key) == session.local {
                    return Err(BAD_INVITE);
                }
                let result = json!({"fingerprint":fingerprint(&peer.key),"username":peer.username});
                session.peer = Some(peer);
                Ok(result)
            }
            "send" => Ok(json!({"packet":session.send(data,now).await?})),
            "receive" if data.len() <= 32768 => Ok(json!({"text":session.receive(data).await?})),
            _ => Err("Check the packet size or end this session before pairing again."),
        }
    }
}

#[cfg(target_os = "android")]
mod android {
    use super::*;
    use jni::{
        JNIEnv,
        objects::{JObject, JString},
        sys::{jlong, jstring},
    };
    use std::sync::{LazyLock, Mutex};

    static DEVICE: LazyLock<Mutex<Device>> = LazyLock::new(|| Mutex::new(Device::new()));

    #[unsafe(no_mangle)]
    pub extern "system" fn Java_chat_cryp_app_Core_request(
        mut env: JNIEnv,
        _: JObject,
        action: JString,
        data: JString,
        now: jlong,
    ) -> jstring {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let op: String = env.get_string(&action).ok()?.into();
            let input = Zeroizing::new(String::from(env.get_string(&data).ok()?));
            Some(DEVICE.lock().ok()?.request(&op, &input, now as f64))
        }))
        .ok()
        .flatten()
        .unwrap_or_else(|| {
            json!({"error":"Device unavailable. Restart the app and pair again."}).to_string()
        });
        let result = Zeroizing::new(result);
        env.new_string(result.as_str())
            .map(|s| s.into_raw())
            .unwrap_or(std::ptr::null_mut())
    }
}
