use crypchat_core::Device;
use rand::Rng;
use serde_json::{Value, json};

fn run(d: &mut Device, op: &str, data: Value) -> Value {
    let s = data.as_str().map_or_else(|| data.to_string(), String::from);
    serde_json::from_str(&d.request(op, &s, 1_800_000_000_000.0)).unwrap()
}
fn secret() -> String {
    format!("R!v3r-{:032x}", rand::rng().random::<u128>())
}

#[test]
fn local_history_requires_its_original_password_key_and_authentication_tag() {
    let mut d = Device::new();
    let password = secret();
    let handle = "fox";
    for bad in [
        "Password1!",
        "abc",
        "UPPERONLY1!",
        "12345678",
        "passwordpasswordpassword",
        "salmonJasmineBreezeLark734",
        "salmonjasminebreezelark734!",
        "SALMONJASMINEBREEZELARK734!",
        "SalmonJasmineBreezeLark!",
    ] {
        assert!(
            run(
                &mut d,
                "create_account",
                json!({ "handle":handle,"password":bad,"drawing":[[[0,0,0],[20,20,5]]] })
            )["error"]
                .is_string()
        );
    }
    let created = run(
        &mut d,
        "create_account",
        json!({ "handle":handle,"password":password,"drawing":[[[0,0,0],[20,20,5]]] }),
    );
    let blob = created["blob"].as_str().unwrap();
    run(&mut d, "reset", json!(""));
    let mut altered = blob.to_owned();
    altered.replace_range(42..43, if &blob[42..43] == "A" { "B" } else { "A" });
    let key = &created["file"];
    for (p, b) in [(secret(), blob), (password.clone(), &altered)] {
        assert!(
            run(
                &mut d,
                "open_profile",
                json!({"handle":"","password":p,"key_file":key,"blob":b})
            )["error"]
                .is_string()
        );
    }
    let valid = json!({"handle":"","password":password,"key_file":key,"blob":blob});
    assert_eq!(run(&mut d, "open_profile", valid)["messages"], json!([]));
}

fn pair(a: &mut Device, b: &mut Device, password: &str, x: &Value, y: &Value) -> (Value, Value) {
    let enroll = |d: &mut Device, invite: &Value| {
        let account = run(
            d,
            "create_account",
            json!({"handle":"fox","password":password,"drawing":[[[0,0,0],[20,20,5]]]}),
        );
        run(d, "connect", invite["invitation"].clone());
        account["file"].clone()
    };
    (enroll(a, y), enroll(b, x))
}

#[test]
fn direct_controls_expire_and_late_updates_do_not_block_delivery() {
    let (mut a, mut b) = (Device::new(), Device::new());
    let password = secret();
    let x = run(&mut a, "create", json!("line"));
    let y = run(&mut b, "create", json!("curve"));
    let _ = pair(&mut a, &mut b, &password, &x, &y);
    let post =
        |d: &mut Device, event: Value| run(d, "post", json!({"contact":"fox","event":event}));
    let read = |d: &mut Device, reply: &Value| {
        run(
            d,
            "ingest",
            json!({"contact":"fox","packet":reply["packet"]}),
        )
    };
    let one = post(&mut a, json!({"op":"write","text":"first message"}));
    let id = &one["messages"][0]["id"];
    assert_eq!(read(&mut b, &one)["messages"][0]["text"], "first message");

    let timed = |device: &mut Device, op: &str, data: Value, age: i64| -> Value {
        serde_json::from_str(&device.request(
            op,
            &data.to_string(),
            1_800_000_000_000.0 + age as f64,
        ))
        .unwrap()
    };
    for (action, window) in [
        (json!({"op":"edit","id":id,"text":"edited"}), 900_000),
        (json!({"op":"unsend","id":id}), 86_400_000),
    ] {
        let data = json!({"contact":"fox","event":action});
        for time in [-1, window + 1] {
            let denied = timed(&mut a, "post", data.clone(), time);
            assert!(denied["error"].is_string() && denied.get("packet").is_none());
        }
        let accepted = timed(&mut a, "post", data, window);
        assert!(accepted["packet"].is_string());
        let late = timed(
            &mut b,
            "ingest",
            json!({"contact":"fox","packet":accepted["packet"]}),
            window + 1,
        );
        assert_eq!(late["messages"][0]["text"], "first message");
        assert!(late["blob"].is_string());
    }
    let after = post(&mut a, json!({"op":"write","text":"following message"}));
    assert_eq!(
        read(&mut b, &after)["messages"][1]["text"],
        "following message"
    );
}

#[test]
fn verified_actions_and_recovery() {
    let (mut a, mut b) = (Device::new(), Device::new());
    let password = secret();
    let x = run(&mut a, "create", json!("line"));
    let y = run(&mut b, "create", json!("curve"));
    let (a_key, _) = pair(&mut a, &mut b, &password, &x, &y);
    let post =
        |d: &mut Device, event: Value| run(d, "post", json!({"contact":"fox","event":event}));
    let read = |d: &mut Device, reply: &Value| {
        run(
            d,
            "ingest",
            json!({"contact":"fox","packet":reply["packet"]}),
        )
    };
    let one = post(&mut a, json!({"op":"write","text":"first message"}));
    let id = &one["messages"][0]["id"];
    assert_eq!(read(&mut b, &one)["messages"][0]["text"], "first message");
    let receipt = |status: &str| json!({"op":"receipt","id":id,"status":status});
    assert_eq!(one["messages"][0]["receipt"], "pending");
    assert!(post(&mut a, receipt("seen"))["error"].is_string());
    assert!(post(&mut b, receipt("pending"))["error"].is_string());
    let delivery = post(&mut b, receipt("delivered"));
    assert_eq!(
        read(&mut a, &delivery)["messages"][0]["receipt"],
        "delivered"
    );
    let seen = post(&mut b, receipt("seen"));
    assert_eq!(read(&mut a, &seen)["messages"][0]["receipt"], "seen");
    let delayed = post(&mut b, receipt("delivered"));
    assert_eq!(read(&mut a, &delayed)["messages"][0]["receipt"], "seen");
    for op in ["edit", "unsend"] {
        let event = if op == "edit" {
            json!({"op":op,"id":id,"text":"forged"})
        } else {
            json!({"op":op,"id":id})
        };
        assert!(post(&mut b, event)["error"].is_string());
    }
    let react = post(&mut b, json!({"op":"react","emoji":"👍","id":id}));
    let saved = read(&mut a, &react);
    assert_eq!(saved["messages"][0]["other"], "👍");
    let edit = post(&mut a, json!({"op":"edit","id":id,"text":"new text"}));
    assert_eq!(read(&mut b, &edit)["messages"][0]["text"], "new text");
    let reply = post(&mut b, json!({"op":"write","quote":id,"text":"reply"}));
    assert_eq!(&read(&mut a, &reply)["messages"][1]["quote"], id);
    let removed = post(&mut a, json!({"op":"unsend","id":id}));
    assert_eq!(read(&mut b, &removed)["messages"][0]["text"], "reply");
    run(&mut a, "reset", json!(""));
    let restored = run(
        &mut a,
        "open_profile",
        json!({"password":password,"handle":"","key_file":a_key,"blob":removed["blob"]}),
    );
    assert_eq!(restored["messages"], removed["messages"]);
    let entry = &restored["messages"][0];
    let deleted = run(
        &mut a,
        "forget",
        json!({"thread":entry["thread"],"id":entry["id"]}),
    );
    assert_eq!(deleted["messages"], json!([]));
}

#[test]
fn removed_account_operations_cannot_create_or_open_a_vault() {
    for action in [
        "register",
        "unlock",
        "upgrade_account",
        "prepare_key",
        "enable_key",
    ] {
        let mut d = Device::new();
        let input = json!({"handle":"fox","password":secret()});
        assert!(run(&mut d, action, input)["error"].is_string());
    }
}

#[test]
fn local_thread_policy_survives_unlock_and_discards_blocked_events() {
    let (mut a, mut b) = (Device::new(), Device::new());
    let password = secret();
    let x = run(&mut a, "create", json!("alpha"));
    let y = run(&mut b, "create", json!("beta"));
    let (_, b_key) = pair(&mut a, &mut b, &password, &x, &y);
    let thread = x["fingerprint"].as_str().unwrap();
    let manage = |d: &mut Device, op: &str| {
        run(
            d,
            "manage",
            json!({"op":op,"thread":thread,"contact":"fox"}),
        )
    };
    let post = |d: &mut Device, text: &str| {
        run(
            d,
            "post",
            json!({"contact":"fox","event":{"op":"write","text":text}}),
        )
    };
    let receive =
        |d: &mut Device, v: Value| run(d, "ingest", json!({"packet":v["packet"],"contact":"fox"}));
    let pulse = |d: &mut Device| run(d, "typing", json!("start"));
    assert!(run(&mut a, "typing", json!("draft text"))["error"].is_string());
    let start = pulse(&mut a);
    assert_eq!(start.as_object().unwrap().len(), 1);
    assert_eq!(receive(&mut b, start.clone()), json!({"typing":true}));
    assert!(receive(&mut b, start)["error"].is_string());
    let stop = run(&mut a, "typing", json!("stop"));
    assert_eq!(receive(&mut b, stop), json!({"typing":false}));
    let delayed = json!({"packet":pulse(&mut a)["packet"],"contact":"fox"});
    let result = b.request("ingest", &delayed.to_string(), 1_800_000_006_000.0);
    assert_eq!(
        serde_json::from_str::<Value>(&result).unwrap(),
        json!({"typing":false})
    );
    assert!(manage(&mut b, "unknown")["error"].is_string());
    assert_eq!(manage(&mut b, "pin")["threads"][thread]["pinned"], true);
    let first = post(&mut a, "first");
    let id = first["messages"][0]["id"].clone();
    assert_eq!(receive(&mut b, first)["messages"][0]["text"], "first");
    manage(&mut b, "block");
    assert!(pulse(&mut b)["error"].is_string());
    assert_eq!(receive(&mut b, pulse(&mut a)), json!({"typing":false}));
    assert!(post(&mut b, "denied")["error"].is_string());
    assert_eq!(
        receive(&mut b, post(&mut a, "hidden"))["messages"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    manage(&mut b, "unblock");
    assert_eq!(
        receive(&mut b, post(&mut a, "visible"))["messages"][1]["text"],
        "visible"
    );
    assert_eq!(manage(&mut b, "clear")["messages"], json!([]));
    let edit = run(
        &mut a,
        "post",
        json!({"contact":"fox","event":{"op":"edit","id":id,"text":"late"}}),
    );
    assert_eq!(receive(&mut b, edit)["messages"], json!([]));
    let saved = manage(&mut b, "block");
    run(&mut b, "reset", json!(""));
    let restored = run(
        &mut b,
        "open_profile",
        json!({"handle":"","key_file":b_key,"password":password,"blob":saved["blob"]}),
    );
    assert_eq!(restored["threads"][thread]["blocked"], true);
    assert_eq!(restored["threads"][thread]["pinned"], true);
    assert_eq!(manage(&mut b, "unpin")["threads"][thread]["pinned"], false);
}

#[test]
fn profile_login_rename_and_portable_backup_require_both_factors() {
    let mut d = Device::new();
    let pass = secret();
    assert!(run(&mut d, "new_key", json!(""))["error"].is_string());
    let invalid = run(
        &mut d,
        "create_account",
        json!({"handle":"bird","password":"weak","drawing":[[[0,0,0],[1,1,5]]]}),
    );
    assert!(invalid["error"].is_string() && invalid["file"].is_null());
    let mut data = json!({"handle":"lark","password":pass});
    let signup = json!({"handle":"lark","password":pass,"drawing":[[[0,0,0],[40,65,12]]]});
    let initial = run(&mut d, "create_account", signup.clone());
    let key = initial["file"].clone();
    let mut stranger = Device::new();
    let other = run(&mut stranger, "create_account", signup)["file"].clone();
    assert!(key.is_string() && other.is_string());
    assert!(key.as_str().unwrap().split('.').nth(2) != other.as_str().unwrap().split('.').nth(2));
    assert!(initial.get("drawing").is_none());
    data["key_file"] = key.clone();
    assert_eq!(initial["username"], "lark");
    let mut peer = Device::new();
    let invitation = run(&mut peer, "create", json!("drawing"))["invitation"].clone();
    run(&mut d, "create", json!("drawing"));
    run(&mut d, "connect", invitation);
    run(
        &mut d,
        "post",
        json!({"contact":"river","event":{"op":"write","text":"private fixture"}}),
    );
    data["handle"] = json!("new_lark");
    data["key_file"] = other.clone();
    for op in ["rename", "backup", "new_backup_code", "verify_removal"] {
        assert!(run(&mut d, op, data.clone())["error"].is_string());
    }
    data["key_file"] = key.clone();
    assert!(run(&mut d, "verify_removal", data.clone())["error"].is_string());
    let changed = run(&mut d, "rename", data.clone());
    assert_eq!(
        run(&mut d, "verify_removal", data.clone()),
        json!({"verified":true})
    );
    assert_eq!(
        run(&mut peer, "connect", changed["invitation"].clone())["username"],
        "new_lark"
    );
    let mut protected = data.clone();
    let generated = run(&mut d, "new_backup_code", data.clone())["backup_code"].clone();
    let code = generated.as_str().unwrap();
    assert_eq!(code.len(), 71);
    assert_ne!(
        generated,
        run(&mut d, "new_backup_code", data.clone())["backup_code"]
    );
    protected["backup_code"] = generated.clone();
    let extra = run(&mut d, "backup", protected)["file"].clone();
    assert!(
        extra
            .as_str()
            .unwrap()
            .starts_with("crypchat-chats-code-1.0.")
    );
    assert!(!extra.as_str().unwrap().contains(code));
    let backup = run(&mut d, "backup", data.clone());
    let file = backup["file"].as_str().unwrap();
    assert!(
        !file.contains("private fixture")
            && !file.contains("new_lark")
            && !file.contains(key.as_str().unwrap())
    );
    assert!(file.starts_with("crypchat-chats-1.0."));
    let legacy_secret = format!("crypchat-login-v1.{}", "A".repeat(43));
    assert!(key.as_str().unwrap().starts_with("crypchat-login-1.0."));
    let export = run(&mut d, "portable_key", data);
    assert!(export.get("recovery").is_none());
    let portable = export["file"].clone();
    assert!(initial.get("recovery").is_none());
    for field in ["backup_code", "recovery"] {
        let mut wrong = json!({"handle":"","password":pass,"key_file":portable});
        wrong[field] = json!("ad".repeat(32));
        assert!(run(&mut Device::new(), "open_profile", wrong)["error"].is_string());
    }
    let mut restored = Device::new();
    for (password, secret_file) in [
        (pass.clone(), Value::Null),
        (pass.clone(), json!(legacy_secret)),
        (secret(), portable.clone()),
    ] {
        let input = json!({"handle":"","password":password,"key_file":secret_file});
        assert!(run(&mut restored, "open_profile", input)["error"].is_string());
    }
    let input = json!({"handle":"","password":pass,"key_file":portable});
    let result = run(&mut restored, "open_profile", input);
    assert_eq!(result["username"], "new_lark");
    assert_eq!(result["messages"], json!([]));
    assert!(run(&mut restored, "restore_chats", json!({"file":file}))["error"].is_string());
    assert!(
        run(
            &mut restored,
            "restore_chats",
            json!({"file":file,"password":secret(),"key_file":portable})
        )["error"]
            .is_string()
    );
    let backup = json!({"file":file,"password":pass,"key_file":portable});
    assert!(run(&mut stranger, "restore_chats", backup.clone())["error"].is_string());
    assert!(
        run(
            &mut restored,
            "restore_chats",
            json!({"file":format!("{file}Z"),"password":pass,"key_file":portable})
        )["error"]
            .is_string()
    );
    let mut import = json!({"file":extra,"password":pass,"key_file":portable});
    for wrong in [Value::Null, json!("ad"), json!("ab".repeat(32))] {
        import["backup_code"] = wrong;
        assert!(run(&mut restored, "restore_chats", import.clone())["error"].is_string());
    }
    import["backup_code"] = generated;
    let result = run(&mut restored, "restore_chats", import);
    assert_eq!(result["added"], 1);
    assert_eq!(result["messages"][0]["text"], "private fixture");
    assert_eq!(run(&mut restored, "restore_chats", backup)["added"], 0);
    let old = json!({"password":pass,"key_file":portable,"file":format!("crypchat-backup-v1.{}",changed["blob"].as_str().unwrap())});
    assert!(run(&mut restored, "restore_chats", old)["error"].is_string());
    assert!(run(&mut restored, "send", json!("no session"))["error"].is_string());
}

#[test]
fn previous_formats_are_rejected_without_changing_the_vault() {
    let mut device = Device::new();
    let password = secret();
    let issued = run(
        &mut device,
        "create_account",
        json!({"handle":"finch","password":password,"drawing":[[[0,0,0],[15,24,4]]]}),
    );
    let key = issued["file"].as_str().unwrap();
    let proof = json!({"handle":"","password":password,"key_file":key});
    let backup = run(&mut device, "backup", proof.clone())["file"]
        .as_str()
        .unwrap()
        .to_owned();
    for version in 1..=4 {
        let file = backup.replace("chats-1.0.", &format!("chats-v{version}."));
        assert!(
            run(
                &mut device,
                "restore_chats",
                json!({"password":password,"key_file":key,"file":file})
            )["error"]
                .is_string()
        );
    }
    assert_eq!(
        run(
            &mut device,
            "restore_chats",
            json!({"password":password,"key_file":key,"file":backup})
        )["added"],
        0
    );
    run(&mut device, "reset", json!(""));
    for version in 1..=5 {
        let old = key.replace("login-1.0.", &format!("login-v{version}."));
        assert!(
            run(
                &mut device,
                "open_profile",
                json!({"handle":"","password":password,"key_file":old})
            )["error"]
                .is_string()
        );
    }
    assert_eq!(run(&mut device, "open_profile", proof)["username"], "finch");
}

#[test]
fn signup_requires_a_bounded_drawing_with_movement() {
    let mut device = Device::new();
    let mut input = json!({"handle":"finch","password":secret()});
    assert!(run(&mut device, "create_account", input.clone())["error"].is_string());
    for drawing in [
        json!([]),
        json!([[]]),
        json!([[[10, 12, 0], [10, 12, 2]]]),
        json!([[[4, 1, 0], [501, 0, 8]]]),
        json!([[[2, 2, 8], [3, 3, 6]]]),
        json!([vec![[1, 2, 0]; 1801]]),
    ] {
        input["drawing"] = drawing;
        let result = run(&mut device, "create_account", input.clone());
        assert!(result["error"].is_string() && result.get("file").is_none());
    }
}

#[test]
fn invite_only_group_survives_lock_and_exports_history_without_membership() {
    let pass = secret();
    let account = |d: &mut Device, name: &str| {
        run(
            d,
            "create_account",
            json!({"handle":name,"password":pass,"drawing":[[[0,0,0],[40,65,12]]]}),
        )
    };
    let (mut a, mut b, mut c) = (Device::new(), Device::new(), Device::new());
    let alice = account(&mut a, "alice");
    let bob = account(&mut b, "bob");
    account(&mut c, "cora");
    let host = "https://192.168.1.2:8443|fixture";
    let create = json!({"op":"create","name":"Test room","host":host,"ttl":3600,"idle":86400,"password":pass,"key_file":alice["file"]});
    let room = run(&mut a, "room_change", create);
    let id = room["id"].clone();
    assert!(id.is_string());
    let invite = room["invite"].as_str().unwrap().split('|').next().unwrap();
    for d in [&mut b, &mut c] {
        let result = run(
            d,
            "room_change",
            json!({"op":"join","invite":invite,"host":host}),
        );
        assert!(result["id"] == id && result.get("invite").is_none());
    }
    let sent = run(
        &mut a,
        "room_change",
        json!({"op":"write","id":id,"text":"private group fixture"}),
    );
    let packet = sent["network"]["pending"].as_str().unwrap();
    assert!(!packet.contains("private group fixture"));
    for d in [&mut b, &mut c] {
        let bad = run(
            d,
            "room_change",
            json!({"op":"ingest","id":id,"packet":format!("{packet}Z")}),
        );
        assert!(bad["error"].is_string());
        for _ in 0..2 {
            let result = run(
                d,
                "room_change",
                json!({"op":"ingest","id":id,"packet":packet}),
            );
            assert_eq!(result["archive"]["messages"].as_array().unwrap().len(), 1);
        }
    }
    let react = run(
        &mut b,
        "room_change",
        json!({"op":"react","id":id,"target":sent["archive"]["messages"][0]["id"],"emoji":"🔥"}),
    );
    let seen = run(
        &mut c,
        "room_change",
        json!({"op":"ingest","id":id,"packet":react["network"]["pending"]}),
    );
    assert_eq!(seen["archive"]["messages"][0]["reactions"]["bob"], "🔥");
    let proof = json!({"handle":"","password":pass,"key_file":bob["file"]});
    let backup = run(&mut b, "backup", proof.clone());
    let mut reopen = proof.clone();
    let pin = run(
        &mut b,
        "room_change",
        json!({"op":"pin","id":id,"pinned":true}),
    );
    assert_eq!(pin["network"]["pending"], react["network"]["pending"]);
    assert_eq!(seen["pinned"], false);
    reopen["blob"] = pin["blob"].clone();
    let mut d = Device::new();
    run(&mut d, "open_profile", reopen);
    let view = run(&mut d, "room_view", id.clone());
    assert!(view["network"]["pending"].is_string());
    assert_eq!(view["list"][0]["pinned"], true);
    assert_eq!(
        run(
            &mut d,
            "room_change",
            json!({"op":"pin","id":id,"pinned":false})
        )["pinned"],
        false
    );
    let mut fresh = Device::new();
    run(&mut fresh, "open_profile", proof);
    let import = json!({"file":backup["file"],"password":pass,"key_file":bob["file"]});
    assert_eq!(run(&mut fresh, "restore_chats", import.clone())["added"], 1);
    assert_eq!(run(&mut fresh, "restore_chats", import)["added"], 0);
    let archived = run(&mut fresh, "room_view", id);
    assert!(
        archived["network"].is_null()
            && archived["archive"]["messages"][0]["text"] == "private group fixture"
    );
}
