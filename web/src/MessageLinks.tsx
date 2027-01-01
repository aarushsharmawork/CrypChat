import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";

// Only a visible, standalone HTTPS address with a plain DNS name is actionable.
// Keep the message itself inert. Never create an anchor, image or preview on receipt.
function destinations(body: string) {
  const found = new Set<string>();
  for (const token of body.split(/\s+/u)) {
    if (found.size === 4) break;
    const candidate = token.replace(/[.,!?;]+$/, "");
    if (
      candidate.length > 2048 ||
      !/^https:\/\/[a-z0-9.-]+(?:[/?#][!-~]*)?$/i.test(candidate) ||
      /[\\<>"'{}|\x60]/.test(candidate)
    )
      continue;
    try {
      const url = new URL(candidate);
      const host = url.hostname;
      if (
        host.length > 253 ||
        !/\.[a-z]{2,63}$/.test(host) ||
        host
          .split(".")
          .some(
            (label) =>
              label.startsWith("xn--") ||
              !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
          )
      )
        continue;
      found.add(url.href);
    } catch {
      continue;
    }
  }
  return [...found];
}

export function MessageLinks({ text }: { text: string }) {
  const urls = useMemo(() => destinations(text), [text]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState("");
  useEffect(() => {
    dialog.current?.close();
    setChoice("");
  }, [text]);
  if (!urls.length) return null;
  return (
    <div className="linkReview">
      {urls.map((url) => (
        <button
          key={url}
          className="link"
          onClick={() => {
            setChoice(url);
            dialog.current?.showModal();
          }}
        >
          <ExternalLink size={14} /> Review {new URL(url).hostname}
        </button>
      ))}
      <dialog
        ref={dialog}
        aria-label="Review external link"
        onClose={() => setChoice("")}
      >
        {choice && urls.includes(choice) && (
          <>
            <h3>Open {new URL(choice).hostname}?</h3>
            <p>
              This site will receive your IP address and the link below. Check
              the address before leaving CrypChat.
            </p>
            <bdi dir="ltr">{choice}</bdi>
            <div className="row between">
              <button
                className="link"
                autoFocus
                onClick={() => dialog.current?.close()}
              >
                Cancel
              </button>
              <button
                className="link"
                onClick={() => {
                  if (
                    !document.hidden &&
                    document.hasFocus() &&
                    dialog.current?.open
                  ) {
                    dialog.current.close();
                    window.open(choice, "_blank", "noopener,noreferrer");
                  }
                }}
              >
                Open site
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
