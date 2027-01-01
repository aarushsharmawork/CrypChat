import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PairCodes } from "./PairCodes";
import {
  ArrowUp,
  ArrowUpRight,
  ArrowLeft,
  Check,
  Copy,
  X,
  MessageCircle,
} from "lucide-react";
import { change, fresh, type Profile } from "./storage";
import { request, type Entry } from "./device";
import { Message } from "./Actions";
import { MessageLinks } from "./MessageLinks";
import { Relay, previewCertificate, hosted, accessHeaders } from "./relay";
import { Tick, useReceipts } from "./Receipts";
import { Directory, directory, ContactMenu, type Control } from "./Directory";
import { AccountHeader, type Theme } from "./Settings";
type Contact = Pick<Profile, "handle" | "invitation" | "fingerprint">;
const channel = new BroadcastChannel("crypchat-local-v1");
function name(handle: string) {
  return handle ? "@" + handle : "Private chat";
}

function useTyping(
  enabled: boolean,
  publish: (packet: string) => Promise<void>,
) {
  const [visible, setVisible] = useState(false);
  const expiry = useRef<number | undefined>(undefined);
  const idle = useRef<number | undefined>(undefined);
  const nextPulse = useRef<number | undefined>(undefined);
  const started = useRef(false);
  const lastPulse = useRef(0);
  function receive(active: boolean) {
    clearTimeout(expiry.current);
    setVisible(active);
    if (active)
      expiry.current = window.setTimeout(() => setVisible(false), 4500);
  }
  function signal(active: boolean) {
    started.current = active;
    lastPulse.current = Date.now();
    void request("typing", active ? "start" : "stop")
      .then(({ packet }) => publish(packet))
      .catch(() => {
        // A missing pulse expires on the peer. Never retry it as a message.
      });
  }
  function stop(notify = true) {
    clearTimeout(idle.current);
    clearTimeout(nextPulse.current);
    nextPulse.current = undefined;
    if (started.current && notify) signal(false);
    started.current = false;
  }
  function edit(hasText: boolean) {
    if (!enabled || !hasText) return stop();
    clearTimeout(idle.current);
    idle.current = window.setTimeout(stop, 2400);
    if (nextPulse.current !== undefined) return;
    const delay = started.current
      ? Math.max(0, 1600 - (Date.now() - lastPulse.current))
      : 200;
    nextPulse.current = window.setTimeout(() => {
      nextPulse.current = undefined;
      signal(true);
    }, delay);
  }
  useEffect(() => {
    if (!enabled) receive(false);
    return () => {
      stop(false);
      clearTimeout(expiry.current);
    };
  }, [enabled]);
  return { visible: enabled && visible, receive, edit, stop };
}
function time(at: number) {
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function CopyCode({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState("ready");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
      setTimeout(() => setState("ready"), 1800);
    } catch {
      setState("manual");
    }
  }
  return state === "manual" ? (
    <textarea
      autoComplete="off"
      spellCheck={false}
      autoCorrect="off"
      readOnly
      aria-label={label}
      onFocus={(e) => e.target.select()}
      value={value}
    />
  ) : (
    <button className="copy" onClick={copy}>
      {state === "copied" ? (
        <>
          <Check size={15} />
          Copied
        </>
      ) : (
        <>
          <Copy size={15} />
          {label}
        </>
      )}
    </button>
  );
}

export function Chat({
  me,
  onNew,
  theme,
}: {
  theme: Theme;
  me: Profile;
  onNew: (p: Profile) => void;
}) {
  const [archive, setArchive] = useState("");
  useEffect(() => {
    const desktop = matchMedia("(min-width: 801px)");
    const resized = () => {
      if (desktop.matches)
        setArchive((value) => (value === "list" ? "" : value));
    };
    desktop.addEventListener("change", resized);
    return () => desktop.removeEventListener("change", resized);
  }, []);
  const [selected, setSelected] = useState<Entry>();
  const [compose, setCompose] = useState<"reply" | "edit" | "forward">();
  const [packet, setPacket] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState("");
  const [forward, setForward] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [others, setOthers] = useState<Contact[]>([]);
  const [peer, setPeer] = useState<Contact>();
  const pairedSession = !!peer;
  const [manual, setManual] = useState(false);
  const [matched, setMatched] = useState(false);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Entry[]>(me.messages);
  const history = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const [threads, setThreads] = useState(me.threads);
  const [retry, setRetry] = useState<number | null>(null);
  const offsets = useRef(new Map<string, number>());
  const [start, setStart] = useState<Record<string, number>>({});
  const prepend = useRef<{ node: HTMLElement; offset: number } | null>(null);
  const [jump, setJump] = useState("");
  const lastThread = useRef<string>("");
  const endDialog = useRef<HTMLDialogElement>(null);
  const [relay] = useState(() => new Relay(setRetry));
  const [wifi, setWifi] = useState("");
  const [address, setAddress] = useState("");
  const [certificate, setCertificate] = useState("");

  const [relayOrigin, setRelayOrigin] = useState(location.origin);
  const wifiInvite = [
    "wifi1." + address + "." + me.invitation,
    relayOrigin,
    certificate,
  ].join("|");
  useEffect(() => {
    if (location.protocol === "https:" || location.hostname === "127.0.0.1")
      void Promise.all([relay.address(), previewCertificate()])
        .then(([id, config]) => {
          if (!config) return;
          setRelayOrigin(config.origin);
          setCertificate(config.leaf);
          setAddress(id);
        })
        .catch(() =>
          setError(
            "Wi-Fi pairing unavailable. Refresh the site or use manual pairing.",
          ),
        );
    return () => relay.close();
  }, [relay]);
  const live = !!peer && pairedSession && !archive;
  const thread = archive || peer?.fingerprint;
  const rows = useMemo(
    () => directory(threads, messages, peer),
    [threads, messages, peer],
  );
  const current = rows.find((r) => r.id === thread);
  const blocked = !!current?.blocked;
  const allowed = live && !blocked;
  const peerBlocked = !!peer && !!threads[peer.fingerprint]?.blocked;
  const indexed = useMemo(() => {
    const cache = new Map<string, Entry[]>();
    return (id: string) => {
      if (!cache.has(id))
        cache.set(
          id,
          messages.filter((m) => m.thread === id),
        );
      return cache.get(id)!;
    };
  }, [messages]);
  const filtered = thread ? indexed(thread) : [];
  const first = thread
    ? (start[thread] ?? Math.max(0, filtered.length - 60))
    : 0;
  const lookup = useMemo(
    () => new Map(filtered.map((m) => [m.id, m.text])),
    [filtered],
  );
  const typing = useTyping(allowed && ready && !manual, (packet) =>
    transmit(packet, true),
  );
  const receive = async (packet: string) => {
    try {
      const result = await change("ingest", {
        packet,
        contact: peer?.handle ?? "",
      });
      if ("typing" in result) {
        typing.receive(result.typing);
        return true;
      }
      if (result.peerName) {
        const handle = result.peerName;
        setPeer((old) => (old ? { ...old, handle } : old));
        setThreads(result.threads);
      }
      if (result.endsTyping) typing.receive(false);
      setMessages(result.messages);
      setCode("");
      setError("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  useEffect(() => {
    if (!pairedSession || !wifi) return;
    void relay.listen(wifi, setReady, receive, setError);
  }, [pairedSession, wifi, relay]);
  useEffect(() => {
    if (wifi || manual) return;
    const announce = () =>
      channel.postMessage({
        type: "present",
        profile: {
          handle: me.handle,
          invitation: me.invitation,
          fingerprint: me.fingerprint,
        },
        paired: peer?.fingerprint,
        pairedSession,
      });
    const leave = () =>
      channel.postMessage({ type: "leave", from: me.fingerprint });
    const handle = ({ data }: MessageEvent) => {
      if (data?.type === "find") announce();
      if (data?.type === "leave") {
        setOthers((old) => old.filter((p) => p.fingerprint !== data.from));
        if (peer && data.from === peer.fingerprint) setReady(false);
      }
      if (data?.type === "present") {
        const p = data.profile;
        if (
          !p ||
          typeof p.handle !== "string" ||
          !/^[a-z][a-z0-9_]{2,23}$/.test(p.handle) ||
          typeof p.invitation !== "string" ||
          p.invitation.length > 8192 ||
          typeof p.fingerprint !== "string" ||
          !/^[0-9a-f]{64}$/.test(p.fingerprint)
        )
          return;
        setOthers((old) =>
          [...old.filter((o) => o.fingerprint !== p.fingerprint), p].slice(-16),
        );
        if (peer && p.fingerprint === peer.fingerprint)
          setReady(
            data.paired === me.fingerprint && data.pairedSession === true,
          );
      }
      if (
        data?.type === "packet" &&
        peer &&
        pairedSession &&
        data.from === peer.fingerprint &&
        data.to === me.fingerprint &&
        typeof data.packet === "string" &&
        data.packet.length <= 32768
      )
        void receive(data.packet);
    };
    channel.addEventListener("message", handle);
    window.addEventListener("pagehide", leave);
    announce();
    channel.postMessage({ type: "find" });
    return () => {
      leave();
      channel.removeEventListener("message", handle);
      window.removeEventListener("pagehide", leave);
    };
  }, [me, peer, pairedSession, wifi, manual]);

  useLayoutEffect(() => {
    const scroll = history.current;
    if (!thread || !scroll || thread === "list") {
      lastThread.current = "";
      return;
    }
    if (start[thread] === undefined)
      setStart((old) => ({ ...old, [thread]: first }));
    if (jump) {
      const target = document.getElementById("entry-" + jump);
      target?.scrollIntoView({ block: "center" });
      target
        ?.querySelector<HTMLElement>(".message")
        ?.focus({ preventScroll: true });
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        target?.animate(
          [
            { backgroundColor: "var(--tint)" },
            { backgroundColor: "transparent" },
          ],
          { duration: 1600 },
        );
      setJump("");
    } else if (prepend.current) {
      const { node, offset } = prepend.current;
      if (scroll.contains(node))
        scroll.scrollTop +=
          node.getBoundingClientRect().top -
          scroll.getBoundingClientRect().top -
          offset;
      prepend.current = null;
    } else if (lastThread.current !== thread) {
      scroll.scrollTop = offsets.current.get(thread) ?? scroll.scrollHeight;
    } else if (bottom.current) scroll.scrollTop = scroll.scrollHeight;
    lastThread.current = thread;
    bottom.current =
      scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 32;
  }, [thread, messages, first, jump, live, typing.visible]);
  async function manage(op: Control, target = current, group?: string) {
    if (!target || busy) return;
    setBusy(true);
    try {
      const saved = await change("manage", {
        thread: target.id,
        contact: target.contact,
        op,
        group,
      });
      setThreads(saved.threads);
      setMessages(saved.messages);
      if (op === "clear" || op === "block") {
        if (target.current) {
          typing.receive(false);
          resetComposer();
          setPacket("");
          relay.cancelPending();
        }
        if (op === "clear") {
          setStart((old) => ({ ...old, [target.id]: 0 }));
          offsets.current.delete(target.id);
        }
      }
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function connect(invitation: string, handle = "") {
    setBusy(true);
    setError("");
    try {
      const parts = invitation.trim().split("|");
      const match = parts[0].match(/^wifi1\.([0-9a-f]{64})\.(cc1\.[\w-]+)$/);
      if (
        parts.length > 1 &&
        (!match ||
          parts.length !== 3 ||
          parts[1] !== relayOrigin ||
          parts[2] !== certificate)
      )
        throw Error(
          "This invitation belongs to a different Wi-Fi preview. Exchange fresh invitations.",
        );
      if (match) accessHeaders();
      if (match && !address)
        throw Error(
          "Open the Wi-Fi preview on both devices to use this invitation.",
        );
      const { fingerprint, username } = await request(
        "connect",
        match?.[2] ?? invitation.trim(),
      );
      setWifi(match?.[1] ?? "");
      setManual(!match && !handle);
      setPeer({ handle: username || handle, invitation, fingerprint });
      if (me.forward) toCurrent(me.forward);
      setCode("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function transmit(packet: string, transient = false) {
    if (!peer) return;
    if (manual) setPacket(packet);
    else if (wifi) await relay.send(packet, transient);
    else
      channel.postMessage({
        type: "packet",
        packet,
        to: peer.fingerprint,
        from: me.fingerprint,
      });
  }
  useReceipts(
    messages,
    peer?.fingerprint,
    live,
    !!peer && pairedSession && !manual && ready && !peerBlocked,
    async (id, status) => {
      try {
        const result = await change("post", {
          contact: peer?.handle ?? "",
          event: { op: "receipt", id, status },
        });
        setMessages(result.messages);
        await transmit(result.packet!);
      } catch (e) {
        setError((e as Error).message);
      }
    },
  );
  async function post(event: Record<string, unknown>) {
    if (!peer || peerBlocked || (!manual && !ready)) {
      setError("Wait for your contact to reconnect before sending.");
      return false;
    }
    if (busy) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await change("post", { contact: peer.handle, event });
      setMessages(result.messages);
      setPending("");
      void transmit(result.packet!).catch((e) =>
        setError((e as Error).message),
      );
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function resetComposer() {
    typing.stop();
    setDraft("");
    setCompose(undefined);
    setSelected(undefined);
  }
  async function send() {
    if (!draft.trim() || busy) return;
    typing.stop(false);
    bottom.current = true;
    const event =
      compose === "edit"
        ? { op: "edit", text: draft, id: selected?.id }
        : {
            op: "write",
            text: draft,
            quote: compose === "reply" ? selected?.id : "",
            forwarded: compose === "forward",
          };
    if (compose !== "edit") setPending(draft);
    if (await post(event)) resetComposer();
    setPending("");
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) input.current?.focus();
    });
  }
  async function action(item: Entry, op: string, value?: string) {
    setError("");
    setNotice("");
    try {
      if (op === "forget") {
        const result = await change("forget", {
          id: item.id,
          thread: item.thread,
        });
        setMessages(result.messages);
        if (selected?.id === item.id) resetComposer();
        setPacket("");
      } else if (op === "copy") {
        try {
          await navigator.clipboard.writeText(item.text);
          setNotice("Copied to your system clipboard.");
        } catch {
          setError(
            "Clipboard blocked. Allow clipboard access for this site to copy text.",
          );
        }
      } else if (op === "forward") setForward(item.text);
      else if (op === "reply" || op === "edit") {
        setCompose(op);
        setSelected(item);
        setDraft(op === "edit" ? item.text : "");
        requestAnimationFrame(() => input.current?.focus());
      } else if (op === "react" || op === "unsend") {
        await post(
          op === "react"
            ? { op, id: item.id, emoji: value }
            : { op, id: item.id },
        );
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function restart(text?: string) {
    try {
      onNew({ ...(await fresh(me.handle, messages, threads)), forward: text });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function toCurrent(text: string) {
    setArchive("");
    setDraft(text);
    setCompose("forward");
    setForward("");
  }
  function view(id: string, message?: string) {
    typing.stop();
    if (thread && thread !== "list" && history.current) {
      if (bottom.current) offsets.current.delete(thread);
      else offsets.current.set(thread, history.current.scrollTop);
    }
    if (message) {
      const index = indexed(id).findIndex((m) => m.id === message);
      if (index >= 0) {
        setStart((prev) => ({
          ...prev,
          [id]: Math.min(prev[id] ?? index, index),
        }));
        setJump(message);
      }
    }
    setArchive(id === peer?.fingerprint ? "" : id);
    setNotice("");
    setError("");
  }
  return (
    <>
      <AccountHeader
        theme={theme}
        profile={me}
        restored={(snapshot) => {
          setMessages(snapshot.messages);
          setThreads(snapshot.threads);
        }}
        updated={(handle, invitation) => {
          onNew({ ...me, handle, invitation });
          if (peer && !peerBlocked && ready && !manual)
            void post({ op: "profile", username: handle });
        }}
        rows={rows}
        busy={busy}
        unblock={(row) => manage("unblock", row)}
      />
      <main className="workspace">
        <Directory
          rows={rows}
          messages={messages}
          selected={thread ?? ""}
          expanded={archive === "list"}
          select={view}
          warm={indexed}
          nearby={peer ? [] : others}
          connect={connect}
          create={() => (peer ? endDialog.current?.showModal() : view(""))}
        />
        <section className={archive === "list" ? "mobileHidden" : ""}>
          <button className="mobileBack" onClick={() => view("list")}>
            <ArrowLeft size={17} />
            Chats
          </button>
          {!archive && !pairedSession ? (
            <div className="pairing">
              {me.forward && (
                <small>Pair a new contact to forward your message.</small>
              )}

              <h2>Pair with someone</h2>
              <p>
                {hosted
                  ? "Add your relay pass in Settings before pairing with another device. Use a second tab to chat locally."
                  : "Pair with an Android phone or browser over Wi-Fi, or open a second tab to try chatting on this device."}
              </p>
              <a
                className="primary"
                href="./"
                target="_blank"
                rel="noopener noreferrer"
              >
                Open second tab
                <ArrowUpRight size={18} />
              </a>
              <h3>Nearby tabs</h3>
              {others.length ? (
                others.map((other) => (
                  <button
                    key={other.fingerprint}
                    className="person"
                    disabled={busy}
                    onClick={() => connect(other.invitation, other.handle)}
                  >
                    <span>@{other.handle}</span>
                    <ArrowUpRight size={16} />
                  </button>
                ))
              ) : (
                <p className="subtle">
                  Waiting for another tab in this browser.
                </p>
              )}
              {address && (
                <details>
                  <summary>
                    {hosted ? "Pair over the private relay" : "Pair over Wi-Fi"}
                  </summary>
                  <p>
                    Show your QR to the other device, then scan its reply. Or
                    exchange invitations privately. Review before connecting.
                  </p>
                  <PairCodes share={wifiInvite} receive={setCode} />
                  <CopyCode value={wifiInvite} label="Copy Wi-Fi invitation" />
                  <textarea
                    autoComplete="off"
                    spellCheck={false}
                    autoCorrect="off"
                    aria-label="Their Wi-Fi invitation"
                    placeholder="Paste their Wi-Fi invitation"
                    maxLength={8192}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <button
                    className="secondary"
                    disabled={!code.trim().startsWith("wifi1.") || busy}
                    onClick={() => connect(code)}
                  >
                    Check Wi-Fi invitation
                  </button>
                </details>
              )}
              <details>
                <summary>Pair manually with Android or another browser</summary>
                <p>
                  Exchange invitations in both directions. Share one invitation
                  with one person only.
                </p>
                <CopyCode value={me.invitation} label="Copy my invitation" />
                <textarea
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  aria-label="Their invitation"
                  placeholder="Paste their invitation"
                  value={code}
                  maxLength={8192}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  className="secondary"
                  disabled={!code.trim() || busy}
                  onClick={() => connect(code)}
                >
                  Check invitation
                </button>
              </details>
            </div>
          ) : (
            <>
              <div className="chatTop row between">
                {current && (
                  <ContactMenu
                    key={current.id}
                    row={current}
                    manage={(op, group) => manage(op, current, group)}
                    busy={busy}
                    self={live ? me.fingerprint : undefined}
                    matched={matched}
                    match={() => setMatched(true)}
                    end={
                      live ? () => endDialog.current?.showModal() : undefined
                    }
                    invite={
                      live && (manual || wifi) ? (
                        <CopyCode
                          value={wifi ? wifiInvite : me.invitation}
                          label={
                            wifi
                              ? "Copy Wi-Fi invitation"
                              : "Copy my invitation"
                          }
                        />
                      ) : null
                    }
                    status={
                      blocked
                        ? "Blocked on this device"
                        : !live
                          ? "Saved on this device"
                          : manual || ready
                            ? "Encrypted"
                            : "Waiting for your contact…"
                    }
                  />
                )}
                {!live && (
                  <button className="link" onClick={() => view("")}>
                    Back
                  </button>
                )}
              </div>
              <div
                className="history"
                ref={history}
                role="log"
                onScroll={(e) => {
                  const el = e.currentTarget;
                  bottom.current =
                    el.scrollHeight - el.clientHeight - el.scrollTop < 32;
                }}
              >
                {first > 0 && thread && (
                  <button
                    className="earlier link"
                    onClick={() => {
                      // The date divider above the previous first message may disappear.
                      const scroll = history.current!;
                      const node =
                        scroll.querySelector<HTMLElement>(".message");
                      if (node)
                        prepend.current = {
                          node,
                          offset:
                            node.getBoundingClientRect().top -
                            scroll.getBoundingClientRect().top,
                        };
                      setStart((prev) => ({
                        ...prev,
                        [thread]: Math.max(0, first - 60),
                      }));
                    }}
                  >
                    Load earlier messages
                  </button>
                )}
                {!filtered.length && !blocked && !typing.visible && (
                  <div className="empty">
                    <MessageCircle size={32} />
                    <h3>{live ? "Say hello" : "No messages left"}</h3>
                    <p>
                      {live
                        ? "Hold a message to react or reply."
                        : "Return to Chats to start another conversation."}
                    </p>
                  </div>
                )}
                {filtered.slice(first).map((m, i) => (
                  <div
                    key={m.id}
                    id={"entry-" + m.id}
                    data-unread={
                      !m.mine && m.receipt === "delivered" ? m.id : undefined
                    }
                  >
                    {(!i || m.at - filtered[first + i - 1].at > 300000) && (
                      <time>
                        {new Date(m.at).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        })}{" "}
                        · {time(m.at)}
                      </time>
                    )}
                    {m.quote && (
                      <blockquote
                        className={
                          m.mine ? "quotedLine sentQuote" : "quotedLine"
                        }
                      >
                        {lookup.has(m.quote) && thread ? (
                          <button
                            aria-label="Go to original message"
                            onClick={() => view(thread, m.quote)}
                          >
                            {lookup.get(m.quote)}
                          </button>
                        ) : (
                          "Original unavailable"
                        )}
                      </blockquote>
                    )}
                    <Message
                      item={m}
                      live={allowed}
                      act={(op, v) => action(m, op, v)}
                    >
                      {m.forwarded && <small>Forwarded</small>}
                      <span className="bubble">{m.text}</span>
                      {m.edited && <small>Edited</small>}
                      {m.mine && <Tick item={m} manual={manual} />}
                      {(m.own || m.other) && (
                        <span className="reactions">
                          {[m.own, m.other].map(
                            (emoji, index) =>
                              emoji && (
                                <span
                                  className="waterGlass"
                                  data-emoji={emoji}
                                  key={index + "-" + emoji}
                                >
                                  <span className="waterFill">{emoji}</span>
                                </span>
                              ),
                          )}
                        </span>
                      )}
                    </Message>
                    <MessageLinks text={m.text} />
                    {manual && allowed && !m.mine && (
                      <button
                        className="link receiptButton"
                        disabled={busy}
                        onClick={() =>
                          void post({ op: "receipt", id: m.id, status: "seen" })
                        }
                      >
                        Prepare seen receipt
                      </button>
                    )}
                  </div>
                ))}
                {pending && (
                  <div className="entry out">
                    <div className="message pending">{pending}</div>
                  </div>
                )}
              </div>
              {typing.visible && (
                <div
                  className="typingBubble"
                  role="status"
                  aria-label="Contact is typing"
                >
                  <i />
                  <i />
                  <i />
                </div>
              )}
              {blocked && (
                <div className="blockNotice">
                  This contact is blocked.
                  <button
                    className="link"
                    disabled={busy}
                    onClick={() => manage("unblock")}
                  >
                    Unblock
                  </button>
                </div>
              )}
              {live && retry !== null && (
                <div className="blockNotice" role="status">
                  {retry ? "Retrying in " + retry + "s" : "Delivery paused"}
                  <button className="link" onClick={() => relay.retryNow()}>
                    Retry now
                  </button>
                </div>
              )}
              {allowed && (
                <>
                  {notice && <small role="status">{notice}</small>}
                  {compose && (
                    <div className="context row between">
                      <span>
                        {compose === "edit"
                          ? "Editing"
                          : compose === "reply"
                            ? "Replying to"
                            : "Forwarding"}{" "}
                        {selected?.text}
                      </span>
                      <button
                        aria-label="Cancel action"
                        onClick={resetComposer}
                      >
                        <X size={17} />
                      </button>
                    </div>
                  )}
                  <div className="field composer">
                    <input
                      aria-label="Message"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      ref={input}
                      placeholder={manual ? "Encrypt a message" : "Message…"}
                      value={draft}
                      maxLength={4096}
                      disabled={busy || (!manual && !ready)}
                      onChange={(e) => {
                        setDraft(e.target.value);
                        typing.edit(!!e.target.value.trim());
                      }}
                      onBlur={() => typing.stop()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing)
                          void send();
                      }}
                    />
                    <button
                      className="send"
                      aria-label="Send"
                      disabled={!draft.trim() || busy}
                      onClick={send}
                    >
                      <ArrowUp size={20} />
                    </button>
                  </div>
                  {manual && (
                    <div className="manual">
                      {packet && (
                        <CopyCode
                          value={packet}
                          label="Copy encrypted packet"
                        />
                      )}
                      <details>
                        <summary>Receive an encrypted packet</summary>
                        <textarea
                          autoComplete="off"
                          spellCheck={false}
                          autoCorrect="off"
                          aria-label="Encrypted packet"
                          placeholder="Paste their packet"
                          maxLength={32768}
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                        />
                        <button
                          className="secondary"
                          disabled={!code.trim()}
                          onClick={() => receive(code.trim())}
                        >
                          Decrypt packet
                        </button>
                      </details>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </section>
        <dialog ref={endDialog}>
          <h3>End this chat?</h3>
          <p>
            Messages stay in your encrypted history. Both devices will need new
            invitations to chat again.
          </p>
          {wifi && (
            <>
              <p>
                Revoking this pairing also clears queued messages on both sides
                on updated hosts.
              </p>
              <button
                className="secondary"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await relay.revoke();
                    restart();
                  } catch {
                    endDialog.current?.close();
                    setError(
                      "Could not confirm revocation. Check the network and host version.",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Revoke this pairing
              </button>
            </>
          )}
          <button className="primary" disabled={busy} onClick={() => restart()}>
            End and start another
          </button>
          <button
            className="secondary"
            onClick={() => endDialog.current?.close()}
          >
            Cancel
          </button>
        </dialog>
        {forward && (
          <dialog
            ref={(node) => {
              if (node && !node.open) node.showModal();
            }}
            onCancel={() => setForward("")}
          >
            <h3>Forward message</h3>
            <blockquote>{forward}</blockquote>
            {peer && pairedSession && !peerBlocked && (
              <button className="primary" onClick={() => toCurrent(forward)}>
                To {name(peer.handle)}
              </button>
            )}
            <p>
              A new pairing closes your current connection. Review the message
              before sending.
            </p>
            <button className="secondary" onClick={() => restart(forward)}>
              Pair a new contact
            </button>
            <button className="link" onClick={() => setForward("")}>
              Cancel
            </button>
          </dialog>
        )}
      </main>
    </>
  );
}
