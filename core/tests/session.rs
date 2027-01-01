use crypchat_core::Device;
use serde_json::Value;

fn call(device: &mut Device, op: &str, data: &str) -> Value {
    serde_json::from_str(&device.request(op, data, 1_800_000_000_000.0)).unwrap()
}

fn pair() -> (Device, Device) {
    let (mut a, mut b) = (Device::new(), Device::new());
    let first = call(&mut a, "create", "simple line");
    let second = call(&mut b, "create", "simple line");
    assert_ne!(first["fingerprint"], second["fingerprint"]);
    assert!(call(&mut a, "connect", first["invitation"].as_str().unwrap())["error"].is_string());
    for (device, other) in [(&mut a, &second), (&mut b, &first)] {
        assert_eq!(
            call(device, "connect", other["invitation"].as_str().unwrap())["fingerprint"],
            other["fingerprint"]
        );
    }
    (a, b)
}

fn send(device: &mut Device, text: &str) -> String {
    let output = call(device, "send", text);
    assert!(output["error"].is_null(), "{output}");
    output["packet"].as_str().unwrap().to_owned()
}

#[test]
fn round_trip_and_reordered_delivery() {
    let (mut a, mut b) = pair();
    let first = send(&mut a, "<script> & नमस्ते");
    assert!(first.starts_with("ccp1."));
    assert_eq!(call(&mut b, "receive", &first)["text"], "<script> & नमस्ते");
    let reply = send(&mut b, "hello");
    assert!(reply.starts_with("ccm1."));
    assert_eq!(call(&mut a, "receive", &reply)["text"], "hello");
    let second = send(&mut a, "two");
    let third = send(&mut a, "three");
    assert_eq!(call(&mut b, "receive", &third)["text"], "three");
    assert_eq!(call(&mut b, "receive", &second)["text"], "two");
}

#[test]
fn rejection_does_not_consume_the_valid_message() {
    let (mut a, mut b) = pair();
    let (_, mut stranger) = pair();
    let first = send(&mut a, "unread message");
    let mut modified = first.clone();
    modified.replace_range(100..101, if &first[100..101] == "A" { "B" } else { "A" });
    assert!(call(&mut b, "receive", &modified)["error"].is_string());
    assert!(call(&mut stranger, "receive", &first)["error"].is_string());
    assert_eq!(call(&mut b, "receive", &first)["text"], "unread message");
    assert!(call(&mut b, "receive", &first)["error"].is_string());
    assert!(call(&mut a, "send", &"x".repeat(4097))["error"].is_string());
    call(&mut a, "reset", "");
    assert!(call(&mut a, "send", "after reset")["error"].is_string());
}

#[test]
fn x25519_rfc7748_first_iteration() {
    // Published input and output from RFC 7748 section 5.2.
    let mut base = [0u8; 32];
    base[0] = 9;
    let public = libsignal_protocol::PrivateKey::deserialize(&base)
        .unwrap()
        .public_key()
        .unwrap();
    let result: String = public
        .public_key_bytes()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    assert_eq!(
        result,
        "422c8e7a6227d7bca1350b3e2bb7279f7897b87bb6854b783c60e80311ae3079"
    );
}

#[test]
fn rejects_invalid_invites_and_replacement() {
    let mut a = Device::new();
    assert!(call(&mut a, "create", "")["error"].is_string());
    call(&mut a, "create", "line");
    for malformed in ["cc1.e30", "bad", "cc2.e30", &"x".repeat(8193)] {
        assert!(call(&mut a, "connect", malformed)["error"].is_string());
    }
    let mut b = Device::new();
    let b_profile = call(&mut b, "create", "line");
    let invite = b_profile["invitation"].as_str().unwrap();
    assert_eq!(
        call(&mut a, "connect", invite)["fingerprint"],
        b_profile["fingerprint"]
    );
    let c = call(&mut Device::new(), "create", "line");
    assert!(call(&mut a, "connect", c["invitation"].as_str().unwrap())["error"].is_string());
}
