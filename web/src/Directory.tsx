import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import {
  Folder,
  Ban,
  Check,
  KeyRound,
  MessageCircle,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Groups } from "./Groups";
import type { Entry, Threads } from "./device";

export type Row = {
  id: string;
  contact: string;
  current: boolean;
  blocked: boolean;
  pinned: boolean;
  group: string;
};
export const title = (row: Row) =>
  row.contact ? "@" + row.contact : row.id ? "Private chat" : "New chat";
export type Control = "pin" | "unpin" | "block" | "unblock" | "clear" | "group";
type DirectoryProps = {
  rows: Row[];
  messages: Entry[];
  selected: string;
  expanded: boolean;
  nearby: { handle: string; fingerprint: string; invitation: string }[];
  select: (id: string, message?: string) => void;
  warm: (id: string) => void;
  connect: (code: string, handle: string) => void;
  create: () => void;
};
export function directory(
  threads: Threads,
  messages: Entry[],
  peer?: { handle: string; fingerprint: string },
) {
  const all = new Map<string, string>();
  if (peer) all.set(peer.fingerprint, peer.handle);
  for (let i = messages.length - 1; i >= 0; i--) {
    const item = messages[i];
    if (!all.has(item.thread)) all.set(item.thread, item.contact);
  }
  for (const [id, value] of Object.entries(threads))
    if (!all.has(id)) all.set(id, value.contact);
  return [...all]
    .map(([id, contact]) => ({
      id,
      contact,
      current: id === peer?.fingerprint,
      pinned: !!threads[id]?.pinned,
      group: threads[id]?.group ?? "",
      blocked: !!threads[id]?.blocked,
    }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
}

export function Directory({
  rows,
  messages,
  selected,
  expanded,
  select,
  warm,
  create,
  nearby,
  connect,
}: DirectoryProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(0);
  const [active, setActive] = useState(false);
  const [hits, setHits] = useState<Entry[]>([]);
  const [scanning, setScanning] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (active) search.current?.focus({ preventScroll: true });
  }, [active]);
  const needle = query.trim().toLocaleLowerCase().replace(/^@/, "");
  const matches = (label: string) => label.toLocaleLowerCase().includes(needle);
  const allowed = (row: Row) => !row.blocked && (!filter || !!row.group);
  const shown = rows.filter(
    (r) => allowed(r) && matches(title(r) + " " + r.id + " " + r.group),
  );
  const people = nearby.filter((p) => matches(p.handle));
  useEffect(() => {
    setHits([]);
    if (!needle) {
      setScanning(false);
      return;
    }
    setScanning(true);
    let cursor = messages.length;
    let frame = 0;
    const eligible = new Set(rows.filter(allowed).map((r) => r.id));
    function chunk() {
      const page: Entry[] = [];
      const end = Math.max(0, cursor - 128);
      while (cursor > end) {
        const m = messages[--cursor];
        if (eligible.has(m.thread) && matches(m.text)) page.push(m);
      }
      if (page.length) setHits((previous) => previous.concat(page));
      if (cursor) frame = requestAnimationFrame(chunk);
      else setScanning(false);
    }
    frame = requestAnimationFrame(chunk);
    return () => cancelAnimationFrame(frame);
  }, [messages, needle, filter, rows]);
  const [limit, setLimit] = useState(30);
  const reset = () => {
    setQuery("");
    setActive(false);
    search.current?.blur();
  };
  const open = (id: string, message?: string) => {
    reset();
    select(id, message);
  };
  const rowButton = (row: Row) => (
    <button
      key={row.id}
      className={"thread " + (selected === row.id ? "current" : "")}
      onFocus={() => warm(row.id)}
      onPointerEnter={() => warm(row.id)}
      onTouchStart={() => warm(row.id)}
      onClick={() => open(row.id)}
    >
      <span className={"avatar " + (!row.current ? "dim" : "")}>
        {row.contact?.[0]?.toUpperCase() || <MessageCircle size={19} />}
      </span>
      <span>
        {title(row)}
        <small>
          {row.blocked
            ? "Blocked"
            : row.current
              ? "Active chat"
              : "Saved on this device"}
        </small>
      </span>
      {row.pinned && <Pin size={15} aria-label="Pinned" />}
    </button>
  );
  return (
    <aside className={expanded ? "expanded" : ""}>
      <div className={"chatTools " + (active ? "searchOpen" : "")}>
        <div className="row between" inert={active}>
          <h2>Chats</h2>
          <div className="row">
            <button
              type="button"
              className="icon"
              aria-label="Search"
              title="Search"
              onClick={() => {
                setActive(true);
              }}
            >
              <Search size={20} />
            </button>
          </div>
        </div>
        <div className="searchRow" inert={!active}>
          <Search size={17} />
          <input
            ref={search}
            autoComplete="off"
            spellCheck={false}
            aria-label="Search chats and messages"
            placeholder="Search chats and messages"
            value={query}
            onKeyDown={(e) => {
              if (e.key === "Escape") reset();
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(30);
            }}
          />
          {(active || query) && (
            <button
              aria-label="Close search"
              onMouseDown={(e) => e.preventDefault()}
              onClick={reset}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      <div
        role="group"
        aria-label="Filter chats"
        className={"filters option" + filter}
      >
        {["All", "Groups"].map((label, i) => (
          <button
            key={label}
            aria-pressed={filter === i}
            onClick={() => setFilter(i)}
          >
            {label}
          </button>
        ))}
      </div>
      {filter === 1 && <Groups query={needle} />}
      {!needle && !filter && (
        <button
          className="link newChat"
          onClick={() => {
            reset();
            create();
          }}
        >
          New chat
        </button>
      )}
      {filter === 0
        ? shown.map(rowButton)
        : Array.from(new Set(shown.map((r) => r.group)))
            .sort()
            .map((group) => (
              <div key={group} className="groupList">
                <h4>
                  <Folder size={16} />
                  {group}
                </h4>
                {shown.filter((row) => row.group === group).map(rowButton)}
              </div>
            ))}
      {!!needle && !filter && !!people.length && (
        <>
          <h4>Nearby tabs</h4>
          {people.map((p) => (
            <button
              key={p.fingerprint}
              className="thread"
              onClick={() => {
                reset();
                select("");
                connect(p.invitation, p.handle);
              }}
            >
              @{p.handle}
            </button>
          ))}
        </>
      )}
      {!!needle && !!hits.length && (
        <>
          <h4>Messages</h4>
          {hits.slice(0, limit).map((item) => (
            <button
              key={item.thread + item.id}
              className="hit"
              onPointerEnter={() => warm(item.thread)}
              onClick={() => open(item.thread, item.id)}
            >
              <strong>
                {item.contact ? "@" + item.contact : "Private chat"}
              </strong>
              <span>{item.text}</span>
            </button>
          ))}
          {hits.length > limit && (
            <button className="link" onClick={() => setLimit(limit + 30)}>
              More results
            </button>
          )}
        </>
      )}
      {scanning ? (
        <div className="scanning" role="status" aria-label="Searching">
          <i />
          <i />
        </div>
      ) : (
        !shown.length &&
        !hits.length &&
        (!needle || filter !== 0 || !people.length) && (
          <p>
            {needle
              ? "No matches on this device."
              : filter
                ? "Open a contact’s menu and choose Add to group to organize chats on this device."
                : "No saved chats yet."}
          </p>
        )
      )}
    </aside>
  );
}

export function animateFrom(el: HTMLElement, point: number[]) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const rect = el.getBoundingClientRect();
  const origin = point[0] - rect.left + "px " + (point[1] - rect.top) + "px";
  el.animate(
    [
      { opacity: 0, transformOrigin: origin, transform: "scale(.06)" },
      { opacity: 1, transformOrigin: origin, transform: "scale(1)" },
    ],
    { duration: 210, easing: "cubic-bezier(.2,.85,.27,1)" },
  );
}
export function ContactMenu({
  row,
  status,
  self,
  matched,
  match,
  end,
  invite,
  manage,
  busy,
}: {
  row: Row;
  status: string;
  self?: string;
  matched: boolean;
  match: () => void;
  end?: () => void;
  invite: ReactNode;
  manage: (op: Control, group?: string) => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"main" | "clear" | "details" | "group">(
    "main",
  );
  const [group, setGroup] = useState("");
  function open(e: MouseEvent<HTMLButtonElement>) {
    const dialog = ref.current!;
    setMode("main");
    const b = e.currentTarget.getBoundingClientRect();
    const point = e.detail
      ? [e.clientX, e.clientY]
      : [b.left + b.width / 2, b.bottom];
    dialog.showModal();
    const left = Math.min(
      innerWidth - dialog.offsetWidth - 12,
      Math.max(12, b.left),
    );
    dialog.style.left = left + "px";
    dialog.style.top =
      Math.max(12, Math.min(innerHeight - 350, b.bottom + 8)) + "px";
    animateFrom(dialog, point);
  }
  function choose(op: Control) {
    ref.current?.close();
    manage(op);
  }
  return (
    <>
      <button
        className="contactName"
        aria-label={"Contact menu for " + title(row)}
        aria-haspopup="dialog"
        onClick={open}
      >
        <span className="avatar">
          {row.contact ? (
            row.contact[0].toUpperCase()
          ) : (
            <MessageCircle size={17} />
          )}
        </span>
        <span>
          <strong>{title(row)}</strong>
          <small>{status}</small>
        </span>
      </button>
      <dialog
        className="contactMenu choices"
        aria-label="Contact options"
        ref={ref}
        onClick={(e) => {
          if (e.target === e.currentTarget) ref.current?.close();
        }}
      >
        {mode === "group" ? (
          <>
            <p>Group chats on this device. Each conversation stays separate.</p>
            <input
              className="field"
              autoComplete="off"
              spellCheck={false}
              autoCorrect="off"
              placeholder="Group name"
              aria-label="Group name"
              value={group}
              maxLength={40}
              onChange={(e) => setGroup(e.target.value)}
            />
            <button
              disabled={!group.trim() || busy}
              onClick={() => {
                ref.current?.close();
                manage("group", group);
              }}
            >
              Save group
            </button>
            {row.group && (
              <button
                disabled={busy}
                onClick={() => {
                  ref.current?.close();
                  manage("group", "");
                }}
              >
                Remove from group
              </button>
            )}
            <button onClick={() => setMode("main")}>Cancel</button>
          </>
        ) : mode === "clear" ? (
          <>
            <p>
              Clear all messages with {title(row)} on this device? This cannot
              be undone. Their copy stays intact.
            </p>
            <button onClick={() => ref.current?.close()}>Cancel</button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => choose("clear")}
            >
              Clear for me
              <Trash2 size={17} />
            </button>
          </>
        ) : mode === "details" ? (
          <>
            {self && (
              <>
                <p>
                  Compare both codes through a trusted channel before sharing
                  sensitive messages.
                </p>
                <p>Your fingerprint</p>
                <code>{self.match(/.{8}/g)?.join(" ")}</code>
              </>
            )}
            <p>Their fingerprint</p>
            <code>{row.id.match(/.{8}/g)?.join(" ")}</code>
            {self && (
              <button disabled={matched} onClick={match}>
                {matched ? "Verified this session" : "Fingerprints match"}
              </button>
            )}
            <button onClick={() => setMode("main")}>Back</button>
          </>
        ) : (
          <>
            <h4>{title(row)}</h4>
            {invite}
            <button
              disabled={busy}
              onClick={() => choose(row.pinned ? "unpin" : "pin")}
            >
              {row.pinned ? "Unpin chat" : "Pin chat"}
              {row.pinned ? <PinOff size={17} /> : <Pin size={17} />}
            </button>
            <button
              onClick={() => {
                setGroup(row.group);
                setMode("group");
              }}
            >
              {row.group ? "Change group" : "Add to group"}
              <Folder size={17} />
            </button>
            <button onClick={() => setMode("details")}>
              {self && matched ? "Verified this session" : "View fingerprint"}
              <KeyRound size={17} />
            </button>
            <button
              disabled={busy}
              onClick={() => choose(row.blocked ? "unblock" : "block")}
            >
              {row.blocked ? "Unblock" : "Block"}
              {row.blocked ? <Check size={17} /> : <Ban size={17} />}
            </button>
            <button className="danger" onClick={() => setMode("clear")}>
              Clear all messages
              <Trash2 size={17} />
            </button>
            {end && (
              <button
                className="danger"
                onClick={() => {
                  ref.current?.close();
                  end();
                }}
              >
                End chat
              </button>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
