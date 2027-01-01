import { useEffect, useRef, useState } from "react";
import { QrCode, ScanLine } from "lucide-react";
import encodeQR from "qr";
import decodeQR from "qr/decode.js";

// One post-quantum invitation spans several frames. The tag detects mixing,
// never replaces peer verification, and is never sent to the host.
const chunk = 480;
export async function tag(text: string) {
  const raw = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(raw).slice(0, 12), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export function PairCodes({
  share,
  receive,
  group = false,
}: {
  share?: string;
  receive?: (value: string) => void;
  group?: boolean;
}) {
  const [mode, setMode] = useState<"show" | "scan" | null>(null);
  const [status, setStatus] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const done = useRef(receive);
  done.current = receive;
  useEffect(() => {
    if (!mode) return;
    const modal = dialog.current!;
    modal.showModal();
    let ended = false,
      tick = 0,
      stream: MediaStream | undefined;
    function stop() {
      ended = true;
      clearTimeout(tick);
      stream?.getTracks().forEach((t) => t.stop());
      modal.close();
      setMode(null);
    }
    function visibility() {
      if (document.hidden) stop();
    }
    document.addEventListener("visibilitychange", visibility);
    const expiry = setTimeout(stop, 90000);
    async function run() {
      if (mode === "show" && share) {
        const id = await tag(share);
        const count = Math.ceil(share.length / chunk);
        if (ended) return;
        const out = canvas.current!,
          ctx = out.getContext("2d")!;
        const frames = Array.from({ length: count }, (_, i) =>
          encodeQR(
            "ccqr1:" +
              id +
              ":" +
              i +
              ":" +
              count +
              ":" +
              share.slice(i * chunk, (i + 1) * chunk),
            "raw",
            { border: 4 },
          ),
        );
        let index = 0;
        function draw() {
          if (ended) return;
          const frame = frames[index];
          out.width = out.height = frame.length * 6;
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, out.width, out.height);
          ctx.fillStyle = "#000";
          frame.forEach((row, y) =>
            row.forEach((dot, x) => {
              if (dot) ctx.fillRect(x * 6, y * 6, 6, 6);
            }),
          );
          setStatus(
            "Frame " +
              (index + 1) +
              " of " +
              count +
              " · Keep scanning until complete.",
          );
          index = (index + 1) % count;
          tick = window.setTimeout(draw, 750);
        }
        draw();
        return;
      }
      const cam = video.current!;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
        audio: false,
      });
      if (ended) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      cam.srcObject = stream;
      await cam.play();
      if (ended) return;
      const buf = document.createElement("canvas"),
        ctx = buf.getContext("2d", { willReadFrequently: true })!;
      const size = Math.min(cam.videoHeight, cam.videoWidth, 1080);
      buf.width = buf.height = size;
      const pieces = new Map<number, string>();
      let key = "";
      async function read() {
        if (ended) return;
        try {
          const side = Math.min(cam.videoHeight, cam.videoWidth);
          ctx.drawImage(
            cam,
            (cam.videoWidth - side) / 2,
            (cam.videoHeight - side) / 2,
            side,
            side,
            0,
            0,
            size,
            size,
          );
          const text = decodeQR(ctx.getImageData(0, 0, size, size));
          const m =
            /^ccqr1:([a-f0-9]{24}):(\d{1,2}):(\d{1,2}):([!-~]{1,480})$/.exec(
              text,
            );
          if (m && +m[3] <= 18 && +m[2] < +m[3]) {
            const token = m[1] + ":" + m[3];
            if (key !== token) {
              pieces.clear();
              key = token;
            }
            pieces.set(+m[2], m[4]);
            setStatus("Scanned " + pieces.size + " of " + m[3]);
            if (pieces.size === +m[3]) {
              const result = Array.from({ length: pieces.size }, (_, i) =>
                pieces.get(i),
              ).join("");
              const verified =
                result.length <= 8192 &&
                result.startsWith(group ? "group1." : "wifi1.") &&
                (await tag(result)) === m[1];
              if (ended) return;
              if (verified) {
                stop();
                done.current?.(result);
                return;
              }
              pieces.clear();
              setStatus("Use the matching CrypChat invitation.");
            }
          } else setStatus("Scan a CrypChat code.");
        } catch {
          /* No readable symbol in this frame. */
        }
        if (!ended) tick = window.setTimeout(read, 140);
      }
      void read();
    }
    void run().catch(() => {
      stream?.getTracks().forEach((t) => t.stop());
      if (!ended)
        setStatus(
          "Could not start QR. Check camera access or paste the invitation.",
        );
    });
    return () => {
      ended = true;
      clearTimeout(expiry);
      clearTimeout(tick);
      document.removeEventListener("visibilitychange", visibility);
      stream?.getTracks().forEach((t) => t.stop());
      modal.close();
    };
  }, [mode, share, group]);
  return (
    <div className="pairCodes">
      {share && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setStatus("");
            setMode("show");
          }}
        >
          <QrCode size={18} />
          Show QR
        </button>
      )}
      {receive && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setStatus("Center the code in the camera.");
            setMode("scan");
          }}
        >
          <ScanLine size={18} />
          Scan QR
        </button>
      )}
      {mode && (
        <dialog
          ref={dialog}
          aria-label="Pair by QR"
          onClose={() => setMode(null)}
        >
          <h3>
            {mode === "scan"
              ? "Scan invitation"
              : group
                ? "Private group invitation"
                : "Wi-Fi invitation"}
          </h3>
          <p>Only share with the intended person. Closes after 90 seconds.</p>
          {mode === "show" ? (
            <canvas ref={canvas} aria-label="Invitation QR" />
          ) : (
            <video muted playsInline ref={video} />
          )}
          <p>{status}</p>
          <button type="button" className="link" onClick={() => setMode(null)}>
            Close QR
          </button>
        </dialog>
      )}
    </div>
  );
}
