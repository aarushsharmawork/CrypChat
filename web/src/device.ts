export interface Entry {
  id: string;
  thread: string;
  contact: string;
  mine: boolean;
  text: string;
  at: number;
  quote: string;
  forwarded: boolean;
  edited: boolean;
  receipt: "pending" | "delivered" | "seen";
  own: string;
  other: string;
}
export type Threads = Record<
  string,
  { contact: string; pinned: boolean; blocked: boolean; group: string }
>;
export type Snapshot = {
  messages: Entry[];
  threads: Threads;
  blob: string;
  packet?: string;
  endsTyping?: boolean;
  peerName?: string;
};
export type RoomInfo = {
  pinned?: boolean;
  list: { id: string; name: string; joined: boolean; pinned: boolean }[];
  id?: string;
  invite?: string;
  archive?: {
    name: string;
    messages: {
      id: string;
      author: string;
      at: number;
      text: string;
      reactions: Record<string, string>;
    }[];
  };
  network?: {
    bearer: string;
    host: string;
    handle: string;
    pending: string | null;
    register: {
      op: "room";
      room: string;
      alias: string;
      admin: string;
      ttl: number;
      idle: number;
    };
  };
};
type Operations = {
  room_view: RoomInfo;
  room_change: RoomInfo & { blob: string };
  create_account: Snapshot & { username: string; file: string };
  open_profile: Snapshot & { username: string };
  portable_key: { file: string };
  verify_removal: { verified: boolean };
  restore_chats: Snapshot & { added: number };
  rename: Snapshot & { username: string; invitation: string };
  backup: { file: string };
  new_backup_code: { backup_code: string };
  manage: Snapshot;
  post: Snapshot;
  ingest: Snapshot | { typing: boolean };
  typing: { packet: string };
  forget: Snapshot;
  reset: object;
  renew: object;
  create: { fingerprint: string; invitation: string };
  connect: { fingerprint: string; username: string };
  send: { packet: string };
  receive: { text: string };
};

const worker = new Worker(new URL("./device.worker.ts", import.meta.url), {
  type: "module",
});
let stopped = false;
export function stopDevice() {
  if (stopped) return;
  stopped = true;
  worker.terminate();
  for (const resolve of pending.values()) resolve({ error: "Session locked." });
  pending.clear();
}
let next = 0;
const pending = new Map<number, (output: unknown) => void>();
worker.onmessage = ({ data }) => {
  pending.get(data.id)?.(data.output);
  pending.delete(data.id);
};
worker.onerror = () => {
  pending.forEach((resolve) =>
    resolve({
      error:
        "Could not load the security module. Rebuild WebAssembly and reload.",
    }),
  );
  pending.clear();
};

export function request<K extends keyof Operations>(
  action: K,
  value: string,
): Promise<Operations[K]> {
  if (stopped) return Promise.reject(Error("Session locked."));
  const id = next++;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(
        Error(
          "The security module timed out. Reload and reconnect both devices.",
        ),
      );
    }, 45000);
    pending.set(id, (output) => {
      clearTimeout(timer);
      if (output && typeof output === "object" && "error" in output)
        reject(Error(String(output.error)));
      else resolve(output as Operations[K]);
    });
    worker.postMessage({ id, action, value });
  });
}
