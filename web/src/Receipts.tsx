import { useEffect, useRef } from "react";
import { Check, CheckCheck } from "lucide-react";
import type { Entry } from "./device";

export function Tick({ item, manual }: { item: Entry; manual: boolean }) {
  const seen = item.receipt === "seen";
  const pending = item.receipt === "pending";
  const Icon = pending ? Check : CheckCheck;
  const label = pending
    ? manual
      ? "Encrypted"
      : "Awaiting delivery"
    : seen
      ? "Seen"
      : "Delivered";
  return (
    <small className={"tick " + item.receipt} aria-label={label} title={label}>
      <Icon size={15} aria-hidden="true" />
      {!pending && label}
    </small>
  );
}

// Only acknowledge viewing when the bubble actually intersects a focused chat.
export function useReceipts(
  messages: Entry[],
  thread: string | undefined,
  active: boolean,
  automatic: boolean,
  send: (id: string, status: "delivered" | "seen") => Promise<void>,
) {
  const sending = useRef(new Set<string>());
  useEffect(() => {
    if (!automatic || !thread) return;
    function issue(id: string, status: "delivered" | "seen") {
      const key = id + status;
      if (sending.current.has(key)) return;
      sending.current.add(key);
      void send(id, status).finally(() => sending.current.delete(key));
    }
    for (const item of messages) {
      if (item.thread === thread && !item.mine && item.receipt === "pending")
        issue(item.id, "delivered");
    }
    if (!active) return;
    const visible = new Set<Element>();
    function check() {
      if (
        document.visibilityState !== "visible" ||
        !document.hasFocus() ||
        document.querySelector("dialog[open]")
      )
        return;
      for (const el of visible) {
        if (!el.isConnected) continue;
        const id = el.closest("[data-unread]")?.getAttribute("data-unread");
        if (id) issue(id, "seen");
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (
            entry.isIntersecting &&
            entry.intersectionRect.height >=
              Math.min(18, entry.boundingClientRect.height)
          )
            visible.add(entry.target);
          else visible.delete(entry.target);
        }
        check();
      },
      { threshold: [0, 0.01, 0.1, 0.5, 1] },
    );
    document
      .querySelectorAll("[data-unread] .bubble")
      .forEach((span) => observer.observe(span));
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    document.addEventListener("close", check, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      document.removeEventListener("close", check, true);
    };
  }, [messages, thread, active, automatic]);
}
