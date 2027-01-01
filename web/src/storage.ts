import {
  request,
  type RoomInfo,
  type Entry,
  type Threads,
  type Snapshot,
} from "./device";

type Saved = { blob: string; version: string };
export const loginPrefix = "crypchat-login-1.0.";
export const backupPrefix = "crypchat-chats-1.0.";
export const codedBackupPrefix = "crypchat-chats-code-1.0.";

function accountSlot(file: string) {
  const match =
    file.startsWith(loginPrefix) &&
    /^([a-f0-9]{64})\.[\w-]+$/.exec(file.slice(loginPrefix.length));
  if (!match || file.length > 512)
    throw Error("Choose a CrypChat 1.0 login key.");
  return match[1];
}
export type Profile = {
  handle: string;
  invitation: string;
  fingerprint: string;
  messages: Entry[];
  threads: Threads;
  forward?: string;
};
const fail =
  "Could not save the encrypted history. Allow site storage, check free space and unlock again.";
const conflict =
  "Another tab changed this profile. Lock and unlock again to read its latest history.";
let database: Promise<IDBDatabase> | undefined;

function open() {
  if (!database)
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("crypchat", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("sealed");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(Error(fail));
    });
  return database;
}
async function load(key: string) {
  const db = await open();
  return new Promise<Saved | undefined>((resolve, reject) => {
    const result = db.transaction("sealed").objectStore("sealed").get(key);
    result.onsuccess = () => resolve(result.result);
    result.onerror = () => reject(Error(fail));
  });
}
let current: { key: string; version: string } | undefined;
async function save(key: string, blob: string, expected?: string) {
  const db = await open();
  const version = crypto.randomUUID();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("sealed", "readwrite", { durability: "strict" });
    const store = tx.objectStore("sealed");
    const read = store.get(key);
    let stale = false;
    read.onsuccess = () => {
      if (read.result?.version !== expected) {
        stale = true;
        tx.abort();
        return;
      }
      store.put({ blob, version }, key);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(Error(stale ? conflict : fail));
  });
  current = { key, version };
}

export type Enrollment = {
  file: string;
  profile: Profile;
  finish: () => Promise<void>;
};
export async function signIn(
  handle: string,
  password: string,
  keyFile?: string,
  strokes?: [number, number, number][][],
): Promise<Profile | Enrollment> {
  if (!window.isSecureContext)
    throw Error("Use HTTPS or localhost to open your encrypted history.");
  try {
    if (!strokes && !keyFile) throw Error("Choose your private login key.");
    const source = keyFile ? accountSlot(keyFile) : "";
    const saved = source ? await load(source) : undefined;
    const result = strokes
      ? await request(
          "create_account",
          JSON.stringify({ handle, password, drawing: strokes }),
        )
      : await request(
          "open_profile",
          JSON.stringify({
            handle: "",
            password,
            key_file: keyFile,
            blob: saved?.blob,
          }),
        );
    const identity = await request(
      "create",
      strokes ? JSON.stringify(strokes) : "fresh session",
    );
    const profile = {
      handle: result.username,
      ...identity,
      messages: result.messages,
      threads: result.threads,
    };
    if ("file" in result && typeof result.file === "string") {
      const dest = accountSlot(result.file);
      if (await load(dest))
        throw Error("This account is already on this device. Choose Unlock.");
      return {
        file: result.file,
        profile,
        finish: () => save(dest, result.blob),
      };
    }
    if (saved) current = { key: source, version: saved.version };
    else await save(source, result.blob);
    return profile;
  } catch (err) {
    await request("reset", "");
    throw err;
  }
}

// Serialize the read/modify/write sequence. Never publish a packet until commit.
let tail: Promise<void> = Promise.resolve();

export async function readLoginKey(file: File) {
  if (file.size > 512) throw Error("Choose a CrypChat 1.0 login key.");
  const text = await file.text();
  accountSlot(text);
  return text;
}
export function change(
  op: "room_change",
  input: unknown,
): Promise<RoomInfo & { blob: string }>;
export function change(
  op: "restore_chats",
  input: {
    file: string;
    password: string;
    key_file: string;
    backup_code?: string;
  },
): Promise<Snapshot & { added: number }>;
export function change(
  op: "rename",
  input: unknown,
): Promise<Snapshot & { username: string; invitation: string }>;
export function change(
  op: "ingest",
  input: unknown,
): Promise<Snapshot | { typing: boolean }>;
export function change(
  op: "post" | "forget" | "manage",
  input: unknown,
): Promise<Snapshot>;
export function change(
  op:
    | "post"
    | "ingest"
    | "forget"
    | "manage"
    | "rename"
    | "restore_chats"
    | "room_change",
  input: unknown,
) {
  const task = tail.then(async () => {
    if (!current) throw Error("Unlock the profile again before sending.");
    const result = await request(op, JSON.stringify(input));
    if ("typing" in result) return result;
    try {
      await save(current.key, result.blob, current.version);
    } catch (error) {
      current = undefined;
      await request("reset", "");
      throw error;
    }
    return result;
  });
  tail = task.then(
    () => {},
    () => {},
  );
  return task;
}
// Serialize removal with saves. A stale tab must never delete a newer snapshot.
export function removeProfile(
  handle: string,
  password: string,
  keyFile: string,
) {
  const task = tail.then(async () => {
    const active = current;
    if (!active || accountSlot(keyFile) !== active.key)
      throw Error("Choose the login key for the current profile.");
    const proof = await request(
      "verify_removal",
      JSON.stringify({ handle, password, key_file: keyFile }),
    );
    if (!proof.verified) throw Error("Profile verification failed.");
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("sealed", "readwrite", {
        durability: "strict",
      });
      const store = tx.objectStore("sealed");
      const read = store.get(active.key);
      let stale = false;
      read.onsuccess = () => {
        if (read.result?.version !== active.version) {
          stale = true;
          tx.abort();
        } else {
          store.delete(active.key);
        }
      };
      tx.onabort = () =>
        reject(Error(stale ? conflict : "Could not delete this profile."));
      tx.oncomplete = () => resolve();
    });
    current = undefined;
    // No identifier or message data crosses tabs.
    removalChannel.postMessage("check");
  });
  tail = task.catch(() => {});
  return task;
}

const removalChannel = new BroadcastChannel("crypchat-profile-removal");
export function watchRemoval(lock: () => void) {
  const check = async () => {
    const active = current;
    if (!active) return;
    const saved = await load(active.key).catch(() => undefined);
    if (!saved && current === active) lock();
  };
  removalChannel.addEventListener("message", check);
  return () => removalChannel.removeEventListener("message", check);
}

export async function fresh(
  handle: string,
  messages: Entry[],
  threads: Threads,
): Promise<Profile> {
  await tail;
  await request("renew", "");
  return {
    handle,
    messages,
    threads,
    ...(await request("create", "new pairing")),
  };
}
