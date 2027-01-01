import { useEffect, useRef, useState } from "react";
import { PairCodes } from "./PairCodes";
import { MessageLinks } from "./MessageLinks";
import { Users, X } from "lucide-react";
import { type RoomInfo, request } from "./device";
import { change, readLoginKey } from "./storage";
import { previewCertificate, accessHeaders, hosted } from "./relay";

const times = new Map([
  [3600, "1 hour"],
  [86400, "24 hours"],
  [604800, "7 days"],
  [1296000, "15 days"],
  [2592000, "30 days"],
  [7776000, "90 days"],
]);
const emojis = [
  "❤️",
  "😂",
  "😮",
  "😢",
  "😡",
  "👍",
  "🔥",
  "👏",
  "🎉",
  "😍",
  "🙏",
  "👀",
];
async function host() {
  const cert = await previewCertificate();
  if (!cert) throw Error("Open the Wi-Fi client to use private groups.");
  return cert.origin + "|" + cert.leaf;
}
type Member = { id: string; approved: boolean };
async function exchange(token: string, body: object, stop: AbortSignal) {
  const result = await fetch("/v1/exchange", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
      ...accessHeaders(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([stop, AbortSignal.timeout(5000)]),
  });
  if (!result.ok)
    throw Error(
      "Check Wi-Fi, the group host and whether your name is already taken.",
    );
  return (await result.json()) as {
    ready: boolean;
    devices?: Member[];
    device?: string;
    packet?: string;
    id?: string;
  };
}

function networkPacket(view: RoomInfo) {
  return view.network?.pending;
}
function Conversation({ initial }: { initial: RoomInfo }) {
  const [view, setView] = useState(initial);
  const [status, setStatus] = useState(
    initial.network
      ? "Connecting…"
      : "Backup history · Join with a private invitation to send.",
  );
  const [connected, setConnected] = useState(false);
  const [draft, setDraft] = useState("");
  const [reaction, setReaction] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [retry, restart] = useState(0);
  const [seconds, countdown] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const pending = useRef(networkPacket(initial));
  const { id, network, invite, archive } = view;
  const [members, setMembers] = useState<Member[]>([]);
  const [managed, setManaged] = useState<boolean>();
  const [remove, setRemove] = useState("");
  const [changing, setChanging] = useState(false);
  async function manage(op: "approve" | "remove", device: string) {
    if (!network || !invite || changing) return;
    setChanging(true);
    setError("");
    try {
      const result = await exchange(
        network.bearer,
        { op, id: device },
        AbortSignal.timeout(5000),
      );
      if (!result.devices) throw Error();
      setMembers(result.devices);
    } catch {
      setError("Membership update unconfirmed. Recheck the device list.");
    } finally {
      setChanging(false);
      setRemove("");
    }
  }
  useEffect(() => {
    if (bottom.current && list.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [archive?.messages.length, query]);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const net = initial.network;
    if (!net) return;
    let timer = 0;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, ms);
      });
    async function sync(channel: NonNullable<typeof net>) {
      const call = (body: object) => exchange(channel.bearer, body, signal);
      while (!signal.aborted) {
        try {
          if ((await host()) !== channel.host)
            throw Error("Reopen the original Wi-Fi host to reach this group.");
          const registration = await call(channel.register);
          if (signal.aborted) return;
          setManaged(!!registration.device);
          if (!registration.ready) {
            setConnected(false);
            setStatus(
              "Awaiting owner approval · Device " +
                registration.device?.slice(0, 16),
            );
            await wait(hosted ? 6000 : 1300);
            continue;
          }
          setConnected(true);
          countdown(0);
          while (!signal.aborted) {
            if (registration.device && initial.invite) {
              const roster = await call({ op: "roster" });
              if (signal.aborted) return;
              setMembers(roster.devices ?? []);
            }
            const packet = pending.current;
            const next = await call({ op: "next" });
            if (signal.aborted) return;
            setStatus(
              next.ready
                ? "Connected · @" + channel.handle
                : "Waiting for another member",
            );
            if (next.packet && next.id) {
              const result = await change("room_change", {
                op: "ingest",
                id,
                packet: next.packet,
              });
              if (signal.aborted) return;
              setView(result);
              await call({ op: "ack", id: next.id });
            }
            if (packet && next.ready) {
              await call({ op: "send", packet });
              if (signal.aborted) return;
              const update = await change("room_change", {
                op: "sent",
                id,
                packet,
              });
              pending.current = networkPacket(update);
              setView(update);
            }
            await wait(
              next.packet || (packet && next.ready)
                ? 180
                : hosted
                  ? 6000
                  : 1100,
            );
          }
        } catch (e) {
          if (signal.aborted) return;
          setConnected(false);
          setStatus(
            e instanceof TypeError
              ? "Check Wi-Fi and reopen the host."
              : (e as Error).message,
          );
          for (let n = 10; n > 0 && !signal.aborted; n--) {
            countdown(n);
            await wait(1000);
          }
        }
      }
    }
    void sync(net);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, initial, retry]);
  async function post(input: object) {
    try {
      setError("");
      const updated = await change("room_change", { id, ...input });
      pending.current = networkPacket(updated);
      setView(updated);
      setReaction("");
      if ("text" in input) {
        setDraft("");
        bottom.current = true;
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <div className="roomStatus">
        {status}{" "}
        {seconds > 0 && (
          <button className="link" onClick={() => restart((n) => n + 1)}>
            Retry now ({seconds}s)
          </button>
        )}
      </div>
      {managed === false && (
        <small>
          Older host · anyone with the invitation can join. Device approval is
          unavailable.
        </small>
      )}
      {invite && managed && connected && (
        <details className="roster" open={members.some((m) => !m.approved)}>
          <summary>Group devices ({members.length})</summary>
          <p>
            Compare the full device code privately before approval. Removal
            clears queued copies for that device. Start a fresh group to change
            the shared secret.
          </p>
          {members.map((m) => (
            <div key={m.id} className="row between">
              <code>{m.id.slice(0, 16)}</code>
              {!m.approved && (
                <button
                  disabled={changing}
                  className="link"
                  onClick={() => void manage("approve", m.id)}
                >
                  Approve
                </button>
              )}
              <button
                disabled={changing}
                className="link"
                onClick={() =>
                  remove === m.id
                    ? void manage("remove", m.id)
                    : setRemove(m.id)
                }
              >
                {remove === m.id
                  ? "Confirm removal"
                  : m.approved
                    ? "Remove"
                    : "Decline"}
              </button>
              {remove === m.id && (
                <button className="link" onClick={() => setRemove("")}>
                  Cancel
                </button>
              )}
            </div>
          ))}
        </details>
      )}
      {network && (
        <details>
          <summary>Group details</summary>
          <button
            className="link"
            onClick={() => void post({ op: "pin", pinned: !view.pinned })}
          >
            {view.pinned ? "Unpin group" : "Pin group"}
          </button>
          <p>
            Undelivered copies expire in {times.get(network.register.ttl)}.
            Inactive memberships expire in {times.get(network.register.idle)}.
            Closing the host clears its queue.
          </p>
          {invite && (
            <>
              <p>
                The invitation contains a shared group secret. Share privately.
              </p>
              <button
                className="link"
                disabled={!connected}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(invite);
                    setError("Private invitation copied.");
                  } catch {
                    setError("Allow clipboard access and try again.");
                  }
                }}
              >
                Copy private invitation
              </button>
              {connected && <PairCodes group share={invite} />}
            </>
          )}
        </details>
      )}
      <input
        className="field"
        aria-label="Search group"
        placeholder="Search members and messages"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <div
        className="groupStream"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          bottom.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {!archive?.messages.length && (
          <p>
            {invite
              ? "Open Group details to invite people."
              : "No group messages yet."}
          </p>
        )}
        {archive?.messages
          .filter((m) =>
            (m.author + " " + m.text)
              .toLowerCase()
              .includes(query.replace(/^@/, "").toLowerCase()),
          )
          .map((m) => (
            <div
              key={m.id}
              className={
                network?.handle === m.author ? "groupLine ownLine" : "groupLine"
              }
            >
              <button
                disabled={!network}
                aria-label={"React to message from " + m.author}
                onClick={() => setReaction(reaction === m.id ? "" : m.id)}
              >
                <small>@{m.author}</small>
                {m.text}
              </button>
              <MessageLinks text={m.text} />
              {Object.entries(m.reactions).map(([author, emoji]) => (
                <span
                  className="waterGlass"
                  key={author + emoji}
                  title={"@" + author}
                  data-emoji={emoji}
                >
                  <span className="waterFill">{emoji}</span>
                </span>
              ))}
              {reaction === m.id && (
                <div className="groupEmoji">
                  {emojis.map((emoji) => (
                    <button
                      type="button"
                      key={emoji}
                      aria-pressed={m.reactions[network!.handle] === emoji}
                      onClick={() =>
                        void post({
                          op: "react",
                          target: m.id,
                          emoji:
                            m.reactions[network!.handle] === emoji ? "" : emoji,
                        })
                      }
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
      </div>
      {error && <small role="status">{error}</small>}
      {network && connected && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void post({ op: "write", text: draft });
          }}
        >
          <input
            className="field"
            autoComplete="off"
            spellCheck={false}
            aria-label="Group message"
            placeholder="Message the group"
            maxLength={2048}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="link" disabled={!draft.trim()}>
            Send
          </button>
        </form>
      )}
      {network?.pending && (
        <small>Saved on this device · Waiting to send</small>
      )}
    </>
  );
}

export function Groups({ query }: { query: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<RoomInfo["list"]>([]);
  const [room, setRoom] = useState<RoomInfo>();
  const [mode, setMode] = useState<"create" | "join">("create");
  const [key, setKey] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void request("room_view", "")
      .then((data) => setList(data.list))
      .catch((e) => setError(e.message));
  }, []);
  const open = (tab: typeof mode) => {
    setMode(tab);
    setError("");
    setKey(undefined);
    dialog.current?.showModal();
  };
  async function submit(input: FormData) {
    setBusy(true);
    setError("");
    try {
      const server = await host();
      const [invite, ...location] = String(input.get("invitation"))
        .trim()
        .split("|");
      if (mode === "join" && location.join("|") !== server)
        throw Error("Use the invitation from this Wi-Fi host.");
      const data =
        mode === "join"
          ? { op: mode, invite, host: server }
          : {
              op: mode,
              host: server,
              name: input.get("name"),
              password: input.get("password"),
              key_file: await readLoginKey(key!),
              ttl: Number(input.get("ttl")),
              idle: Number(input.get("idle")),
            };
      const result = await change("room_change", data);
      setList(result.list);
      setRoom(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setKey(undefined);
    }
  }
  return (
    <>
      <div className="row between">
        <button className="link" onClick={() => open("create")}>
          Create group
        </button>
        <button className="link" onClick={() => open("join")}>
          Join group
        </button>
      </div>
      {list
        .filter((item) => item.name.toLowerCase().includes(query))
        .map((item) => (
          <button
            key={item.id}
            className="thread"
            onClick={async () => {
              try {
                setRoom(await request("room_view", item.id));
                dialog.current?.showModal();
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            <span className="avatar">
              <Users size={20} />
            </span>
            <span>
              {item.name}
              <small>
                {item.pinned ? "Pinned · " : ""}
                {item.joined ? "Private group" : "Backup history"}
              </small>
            </span>
          </button>
        ))}
      <dialog
        className="groupDialog"
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={(e) => {
          if (e.target !== e.currentTarget) return;
          void request("room_view", "")
            .then((data) => setList(data.list))
            .catch((e) => setError(e.message));
          setRoom(undefined);
          setKey(undefined);
          setError("");
          dialog.current?.querySelector("form")?.reset();
        }}
      >
        <div className="row between">
          <h2>
            {room?.archive?.name ??
              (mode === "create" ? "Create group" : "Join group")}
          </h2>
          <button
            className="icon"
            aria-label="Close group"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        {room ? (
          <Conversation initial={room} />
        ) : (
          <form
            key={mode}
            className="groupForm"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(new FormData(e.currentTarget));
            }}
          >
            {mode === "create" ? (
              <>
                <label>
                  Group name
                  <input
                    className="field"
                    name="name"
                    required
                    maxLength={40}
                    autoComplete="off"
                  />
                </label>
                <label>
                  Delete undelivered messages after
                  <select className="field" name="ttl" defaultValue={86400}>
                    {[...times].slice(0, 5).map(([n, label]) => (
                      <option key={n} value={n}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Remove inactive memberships after
                  <select className="field" name="idle" defaultValue={2592000}>
                    {[...times].slice(1).map(([n, label]) => (
                      <option key={n} value={n}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  These limits are fixed at creation. If the owner expires, the
                  host clears the group. Local chats stay on each device.
                </small>
                <label>
                  Current password
                  <input
                    className="field"
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <label className="filePick">
                  {key ? "Key selected · Change" : "Choose private login key"}
                  <input
                    aria-label="Group login key"
                    type="file"
                    onChange={(e) => {
                      setKey(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </>
            ) : (
              <>
                <PairCodes
                  group
                  receive={(value) => {
                    const field =
                      dialog.current?.querySelector<HTMLTextAreaElement>(
                        'textarea[name="invitation"]',
                      );
                    if (field) field.value = value;
                  }}
                />
                <label>
                  Private group invitation
                  <textarea
                    name="invitation"
                    autoComplete="off"
                    spellCheck={false}
                    required
                    maxLength={4096}
                  />
                </label>
                <small>
                  Only use invitations sent privately by people you trust. Your
                  current username will identify you in this group.
                </small>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <button
              className="primary"
              disabled={busy || (mode === "create" && !key)}
            >
              {busy
                ? "Opening…"
                : mode === "create"
                  ? "Create private group"
                  : "Join private group"}
            </button>
          </form>
        )}
      </dialog>
    </>
  );
}
