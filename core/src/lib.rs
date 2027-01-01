//! Device-side Signal session management for CrypChat.
#![deny(unsafe_op_in_unsafe_fn)]

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use futures::FutureExt;
use libsignal_protocol::*;
use rand::{Rng, SeedableRng, TryRngCore, rngs::OsRng};
use rand_chacha::ChaCha20Rng;
use serde::{Deserialize, Serialize};
use sha3::{Digest, Sha3_256};
use std::time::{Duration, UNIX_EPOCH};
use zeroize::Zeroizing;

mod bridge;
mod vault;
pub use bridge::Device;

type Result<T> = std::result::Result<T, &'static str>;
const BAD_INVITE: &str = "Invalid invitation. Copy the entire invitation from another device.";
const BAD_MESSAGE: &str =
    "Could not authenticate this message. Check the sender and copy a new, unread packet.";
const NO_RANDOM: &str = "Secure randomness unavailable. Restart on a supported device.";
const BAD_KEY: &str = "Key setup failed. Start a fresh session on both devices.";
const MAX_TEXT: usize = 4096;
const KEY_TYPE: kem::KeyType = kem::KeyType::MLKEM1024;

fn random() -> Result<ChaCha20Rng> {
    let mut secret = Zeroizing::new([0; 32]);
    OsRng.try_fill_bytes(&mut *secret).map_err(|_| NO_RANDOM)?;
    Ok(ChaCha20Rng::from_seed(*secret))
}

fn fingerprint(key: &IdentityKey) -> String {
    format!("{:x}", Sha3_256::digest(key.serialize()))
}

fn address(key: &IdentityKey) -> ProtocolAddress {
    ProtocolAddress::new(
        fingerprint(key),
        DeviceId::new(1).expect("fixed device number"),
    )
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Invitation {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    username: String,
    registration: u32,
    identity: String,
    signed: String,
    signature: String,
    one_time: String,
    kem: String,
    kem_signature: String,
}

fn decode(value: &str) -> Result<Vec<u8>> {
    B64.decode(value).map_err(|_| BAD_INVITE)
}

struct Contact {
    username: String,
    key: IdentityKey,
    bundle: PreKeyBundle,
}

impl Invitation {
    fn read(encoded: &str) -> Result<Contact> {
        let bytes = decode(encoded.strip_prefix("cc1.").ok_or(BAD_INVITE)?)?;
        let invite: Self = serde_json::from_slice(&bytes).map_err(|_| BAD_INVITE)?;
        let key = IdentityKey::decode(&decode(&invite.identity)?).map_err(|_| BAD_INVITE)?;
        let signed = decode(&invite.signed)?;
        let signature = decode(&invite.signature)?;
        let pq = decode(&invite.kem)?;
        let pq_signature = decode(&invite.kem_signature)?;
        let kem_key = kem::PublicKey::deserialize(&pq).map_err(|_| BAD_INVITE)?;
        if (!invite.username.is_empty() && !vault::valid_handle(&invite.username))
            || !(1..=16380).contains(&invite.registration)
            || kem_key.key_type() != KEY_TYPE
            || !key.public_key().verify_signature(&signed, &signature)
            || !key.public_key().verify_signature(&pq, &pq_signature)
        {
            return Err(BAD_INVITE);
        }
        let bundle = PreKeyBundle::new(
            invite.registration,
            address(&key).device_id(),
            Some((
                1.into(),
                PublicKey::deserialize(&decode(&invite.one_time)?).map_err(|_| BAD_INVITE)?,
            )),
            1.into(),
            PublicKey::deserialize(&signed).map_err(|_| BAD_INVITE)?,
            signature,
            1.into(),
            kem_key,
            pq_signature,
            key,
        )
        .map_err(|_| BAD_INVITE)?;
        Ok(Contact {
            key,
            bundle,
            username: invite.username,
        })
    }
}

struct Session {
    store: InMemSignalProtocolStore,
    local: ProtocolAddress,
    peer: Option<Contact>,
    invitation: Invitation,
}

impl Session {
    async fn create(strokes: &str, now: u64, username: String) -> Result<(Self, String)> {
        if strokes.is_empty() || strokes.len() > 65536 {
            return Err("Draw a short line in the pad and try again.");
        }
        let mut rng = random()?;
        let mut secret = Zeroizing::new([0u8; 32]);
        rng.fill(&mut *secret);
        let seed = Zeroizing::new(<[u8; 32]>::from(
            Sha3_256::new()
                .chain_update(b"CrypChat/device/v1")
                .chain_update((strokes.len() as u64).to_be_bytes())
                .chain_update(strokes.as_bytes())
                .chain_update(*secret)
                .finalize(),
        ));
        let keys = IdentityKeyPair::generate(&mut ChaCha20Rng::from_seed(*seed));
        let registration = rng.random_range(1..=16380);
        let mut store = InMemSignalProtocolStore::new(keys, registration).map_err(|_| BAD_KEY)?;
        let one = KeyPair::generate(&mut rng);
        let signed = KeyPair::generate(&mut rng);
        let pq = kem::KeyPair::generate(KEY_TYPE, &mut rng);
        let signature = keys
            .private_key()
            .calculate_signature(&signed.public_key.serialize(), &mut rng)
            .map_err(|_| BAD_KEY)?;
        let pq_signature = keys
            .private_key()
            .calculate_signature(&pq.public_key.serialize(), &mut rng)
            .map_err(|_| BAD_KEY)?;
        let timestamp = Timestamp::from_epoch_millis(now);
        store
            .save_pre_key(1.into(), &PreKeyRecord::new(1.into(), &one))
            .await
            .map_err(|_| BAD_KEY)?;
        store
            .save_signed_pre_key(
                1.into(),
                &SignedPreKeyRecord::new(1.into(), timestamp, &signed, &signature),
            )
            .await
            .map_err(|_| BAD_KEY)?;
        store
            .save_kyber_pre_key(
                1.into(),
                &KyberPreKeyRecord::new(1.into(), timestamp, &pq, &pq_signature),
            )
            .await
            .map_err(|_| BAD_KEY)?;
        let invite = Invitation {
            username,
            registration,
            identity: B64.encode(keys.identity_key().serialize()),
            signed: B64.encode(signed.public_key.serialize()),
            signature: B64.encode(signature),
            one_time: B64.encode(one.public_key.serialize()),
            kem: B64.encode(pq.public_key.serialize()),
            kem_signature: B64.encode(pq_signature),
        };
        let encoded = B64.encode(serde_json::to_vec(&invite).map_err(|_| BAD_KEY)?);
        Ok((
            Self {
                store,
                local: address(keys.identity_key()),
                peer: None,
                invitation: invite,
            },
            format!("cc1.{encoded}"),
        ))
    }

    async fn send(&mut self, text: &str, now: u64) -> Result<String> {
        if text.trim().is_empty() || text.len() > MAX_TEXT {
            return Err("Enter a message of 1 to 4096 UTF-8 bytes.");
        }
        let peer = self.peer.as_ref().ok_or(BAD_INVITE)?;
        let remote = address(&peer.key);
        let mut rng = random()?;
        let mut store = self.store.clone();
        let time = UNIX_EPOCH + Duration::from_millis(now);
        if store
            .load_session(&remote)
            .await
            .map_err(|_| BAD_KEY)?
            .is_none()
        {
            initiate_session(
                &remote,
                &self.local,
                &mut store.session_store,
                &mut store.identity_store,
                &peer.bundle,
                time,
                &mut rng,
            )
            .await
            .map_err(|_| BAD_KEY)?;
        }
        let message = message_encrypt(
            text.as_bytes(),
            &remote,
            &self.local,
            &mut store.session_store,
            &mut store.identity_store,
            time,
            &mut rng,
        )
        .await
        .map_err(|_| BAD_KEY)?;
        let kind = match message {
            CiphertextMessage::PreKeySignalMessage(_) => "ccp1",
            CiphertextMessage::SignalMessage(_) => "ccm1",
            _ => return Err(BAD_KEY),
        };
        self.store = store;
        Ok(format!("{kind}.{}", B64.encode(message.serialize())))
    }

    async fn receive(&mut self, packet: &str) -> Result<String> {
        let peer = self.peer.as_ref().ok_or(BAD_INVITE)?;
        let (kind, body) = packet.split_once('.').ok_or(BAD_MESSAGE)?;
        let data = B64.decode(body).map_err(|_| BAD_MESSAGE)?;
        let message = match kind {
            "ccp1" => {
                let pre =
                    PreKeySignalMessage::try_from(data.as_slice()).map_err(|_| BAD_MESSAGE)?;
                if pre.identity_key() != &peer.key
                    || pre.pre_key_id() != Some(1.into())
                    || pre.kyber_pre_key_id() != Some(1.into())
                    || pre.kyber_ciphertext().is_none_or(|ct| {
                        ct.first().and_then(|x| kem::KeyType::try_from(*x).ok()) != Some(KEY_TYPE)
                    })
                {
                    return Err(BAD_MESSAGE);
                }
                CiphertextMessage::PreKeySignalMessage(pre)
            }
            "ccm1" => CiphertextMessage::SignalMessage(
                SignalMessage::try_from(data.as_slice()).map_err(|_| BAD_MESSAGE)?,
            ),
            _ => return Err(BAD_MESSAGE),
        };
        // Apply state only after authentication and application validation both succeed.
        let mut store = self.store.clone();
        let plaintext = message_decrypt(
            &message,
            &address(&peer.key),
            &self.local,
            &mut store.session_store,
            &mut store.identity_store,
            &mut store.pre_key_store,
            &store.signed_pre_key_store,
            &mut store.kyber_pre_key_store,
            &mut random()?,
        )
        .await
        .map_err(|_| BAD_MESSAGE)?;
        if plaintext.is_empty() || plaintext.len() > MAX_TEXT {
            return Err(BAD_MESSAGE);
        }
        let text = String::from_utf8(plaintext).map_err(|_| BAD_MESSAGE)?;
        self.store = store;
        Ok(text)
    }
}
