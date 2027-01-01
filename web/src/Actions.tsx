import {
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  type ReactNode,
  type PointerEvent,
} from "react";
import {
  CornerUpLeft,
  Copy,
  Forward,
  Pencil,
  Trash2,
  Undo2,
  Plus,
  Ellipsis,
} from "lucide-react";
import type { Entry } from "./device";
import { animateFrom } from "./Directory";

type Props = {
  item: Entry;
  live: boolean;
  act: (op: string, value?: string) => void;
};
const symbols = [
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
function HoldButton({
  onConfirm,
  children,
  ...props
}: {
  onConfirm: () => void;
  children: ReactNode;
  className?: string;
}) {
  const started = useRef<number | null>(null);
  const clear = (el: HTMLButtonElement) => {
    started.current = null;
    el.removeAttribute("data-pressing");
  };
  return (
    <button
      {...props}
      type="button"
      title="Hold to confirm"
      data-confirm=""
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        started.current = performance.now();
        e.currentTarget.setAttribute("data-pressing", "");
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerLeave={(e) => clear(e.currentTarget)}
      onPointerMove={(e) => {
        if (started.current === null) return;
        const b = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < b.left ||
          e.clientX > b.right ||
          e.clientY < b.top ||
          e.clientY > b.bottom
        )
          clear(e.currentTarget);
      }}
      onPointerCancel={(e) => clear(e.currentTarget)}
      onBlur={(e) => clear(e.currentTarget)}
      onPointerUp={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const ready =
          started.current !== null &&
          performance.now() - started.current >= 400;
        clear(e.currentTarget);
        if (ready) onConfirm();
      }}
      onClick={(e) => {
        if (e.detail === 0) onConfirm();
      }}
    >
      {children}
    </button>
  );
}

export function Message({
  item,
  live,
  act,
  children,
}: { children: ReactNode } & Props) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const start = useRef([0, 0]);
  const pressed = useRef<Animation | null>(null);
  function cancel() {
    window.clearTimeout(timer.current);
    pressed.current?.cancel();
  }
  useEffect(() => cancel, []);
  function hold(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    cancel();
    start.current = [e.clientX, e.clientY];
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      pressed.current = e.currentTarget.animate(
        [{ transform: "scale(1)" }, { transform: "scale(.94)" }],
        { duration: 400 },
      );
    timer.current = window.setTimeout(() => setOpen(true), 400);
  }
  return (
    <div className={"entry " + (item.mine ? "out" : "in")}>
      <div
        className="message"
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onPointerDown={hold}
        onPointerCancel={cancel}
        onPointerLeave={cancel}
        onPointerUp={cancel}
        onPointerMove={(e) => {
          if (
            Math.hypot(
              e.clientX - start.current[0],
              e.clientY - start.current[1],
            ) > 9
          )
            cancel();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          cancel();
          start.current = [e.clientX, e.clientY];
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (
            ["Enter", " ", "ContextMenu"].includes(e.key) ||
            (e.shiftKey && e.key === "F10")
          ) {
            e.preventDefault();
            const box = e.currentTarget.getBoundingClientRect();
            start.current = [
              box.left + box.width / 2,
              box.top + box.height / 2,
            ];
            setOpen(true);
          }
        }}
        onClick={(e) => {
          if (open) return;
          const box = e.currentTarget.getBoundingClientRect();
          start.current = e.detail
            ? [e.clientX, e.clientY]
            : [box.left + box.width / 2, box.top + box.height / 2];
          setOpen(true);
        }}
      >
        {children}
      </div>
      <button
        className="more icon"
        aria-label="Message actions"
        onClick={(e) => {
          start.current = [e.clientX, e.clientY];
          setOpen(true);
        }}
      >
        <Ellipsis size={17} />
      </button>
      {open && (
        <Actions
          origin={start.current}
          item={item}
          live={live}
          act={act}
          close={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function Actions({
  item,
  live,
  act,
  close,
  origin,
}: Props & { close: () => void; origin: number[] }) {
  const age = Date.now() - item.at;
  const [more, setMore] = useState(false);
  const [confirm, setConfirm] = useState("");
  const popup = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = popup.current!;
    el.showModal();
    const align = () => {
      const width = el.offsetWidth;
      const left = origin[0] - width * (item.mine ? 0.85 : 0.15);
      el.style.left =
        Math.max(4, Math.min(innerWidth - width - 4, left)) + "px";
      el.style.top =
        Math.max(
          4,
          Math.min(innerHeight - el.offsetHeight - 4, origin[1] - 82),
        ) + "px";
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(el);
    window.addEventListener("resize", align);
    animateFrom(el, origin);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
      el.close();
    };
  }, []);
  function pick(action: string, value?: string) {
    close();
    act(action, value);
  }
  return (
    <dialog
      className={"actions " + (item.mine ? "right" : "")}
      ref={popup}
      aria-label="Message actions"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {live && !confirm && (
        <div className="emojis" role="group" aria-label="Tap to react">
          {symbols.slice(0, more ? 12 : 6).map((emoji) => (
            <button
              type="button"
              key={emoji}
              aria-label={"React " + emoji}
              aria-pressed={item.own === emoji}
              onClick={() => pick("react", item.own === emoji ? "" : emoji)}
            >
              {emoji}
            </button>
          ))}
          {!more && (
            <button aria-label="More reactions" onClick={() => setMore(true)}>
              <Plus size={17} />
            </button>
          )}
        </div>
      )}
      <div className={"focusMessage " + (item.mine ? "sent" : "")}>
        {item.text}
      </div>
      <div className="choices">
        {!confirm && live && <small className="holdHint">Tap to react</small>}
        {confirm ? (
          <>
            <p>
              {confirm === "forget"
                ? "Hold to delete this message from your saved history."
                : "Hold to request removal on the other device. Existing copies may survive."}
            </p>
            <HoldButton className="danger" onConfirm={() => pick(confirm)}>
              {confirm === "forget" ? "Delete for me" : "Confirm unsend"}
              <Trash2 size={18} />
            </HoldButton>
            <button onClick={close}>Cancel</button>
          </>
        ) : (
          <>
            {live && (
              <HoldButton onConfirm={() => pick("reply")}>
                Reply
                <span className="actionHold" aria-hidden="true">
                  Hold
                </span>
                <CornerUpLeft size={18} />
              </HoldButton>
            )}
            <button onClick={() => pick("copy")}>
              Copy
              <Copy size={18} />
            </button>
            <button onClick={() => pick("forward")}>
              Forward
              <Forward size={18} />
            </button>
            {live && item.mine && age >= 0 && age <= 15 * 60_000 && (
              <HoldButton onConfirm={() => pick("edit")}>
                Edit
                <span className="actionHold" aria-hidden="true">
                  Hold
                </span>
                <Pencil size={18} />
              </HoldButton>
            )}
            {live && item.mine && age >= 0 && age <= 24 * 60 * 60_000 && (
              <button onClick={() => setConfirm("unsend")}>
                Unsend
                <Undo2 size={18} />
              </button>
            )}
            <button className="danger" onClick={() => setConfirm("forget")}>
              Delete
              <Trash2 size={18} />
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
