import { useState, useRef, type PointerEvent } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  PenLine,
  Shuffle,
  Trash2,
  Undo2,
} from "lucide-react";
import { signIn, readLoginKey, type Profile, type Enrollment } from "./storage";
import { saveFile } from "./Settings";

type Point = [number, number, number];

function randomName() {
  const [a, b, n] = crypto.getRandomValues(new Uint16Array(3));
  return (
    ["quiet", "woven", "swift", "moss", "lunar", "soft", "pine", "copper"][
      a % 8
    ] +
    ["otter", "fox", "lark", "cloud", "fern", "kite", "cove", "owl"][b % 8] +
    (100 + (n % 900))
  );
}

export function Identity({ onCreate }: { onCreate: (p: Profile) => void }) {
  const [handle, setHandle] = useState("");
  const [unlock, setUnlock] = useState(
    () => sessionStorage.getItem("unlock") === "1",
  );
  const [password, setPassword] = useState("");
  const [keyFile, setKeyFile] = useState<File>();
  const [enrollment, setEnrollment] = useState<Enrollment>();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  async function saveKey(account: Enrollment) {
    setSaving(true);
    setError("");
    try {
      await saveFile(account.file, "key");
      setSaved(true);
    } catch {
      setError("Key not saved. Choose a private location and try again.");
    } finally {
      setSaving(false);
    }
  }
  async function finish(account: Enrollment, file: File) {
    setSaving(true);
    setError("");
    try {
      if ((await readLoginKey(file)) !== account.file)
        throw Error("Select the key you just saved for this account.");
      await account.finish();
      sessionStorage.setItem("unlock", "1");
      onCreate(account.profile);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  const [show, setShow] = useState(false);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pointer = useRef<number | null>(null);
  function draw(e: PointerEvent<SVGSVGElement>, start = false) {
    if (
      busy ||
      !e.isPrimary ||
      e.button > 0 ||
      (!start && pointer.current !== e.pointerId)
    )
      return;
    if (start) {
      pointer.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      setError("");
    }
    const bounds = e.currentTarget.getBoundingClientRect();
    const point: Point = [
      Math.round(
        Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width)) *
          500,
      ),
      Math.round(
        Math.max(0, Math.min(1, (e.clientY - bounds.top) / bounds.height)) *
          220,
      ),
      Math.round(e.timeStamp),
    ];
    setStrokes((old) => {
      if (old.reduce((sum, line) => sum + line.length, 0) >= 1800) return old;
      if (start || !old.length) return [...old, [point]];
      return [...old.slice(0, -1), [...old[old.length - 1], point]];
    });
  }
  async function create() {
    if (!unlock && !/^[a-z][a-z0-9_]{2,23}$/.test(handle))
      return setError(
        "Use 3–24 letters, numbers or underscores. Start with a letter.",
      );
    if (
      !unlock &&
      !strokes.some((line) =>
        line.some(([x, y]) => x !== line[0][0] || y !== line[0][1]),
      )
    )
      return setError("Draw a line or shape in the pad to continue.");
    if (!password) return setError("Enter your password to continue.");
    if (unlock && !keyFile)
      return setError("Choose your private login key to continue.");
    setBusy(true);
    setError("");
    try {
      const result = await signIn(
        handle,
        password,
        keyFile ? await readLoginKey(keyFile) : undefined,
        unlock
          ? undefined
          : strokes.map((line) =>
              line.map(([x, y, time]): Point => [
                x,
                y,
                time - strokes[0][0][2],
              ]),
            ),
      );
      if ("file" in result) {
        setEnrollment(result);
        setPassword("");
        setStrokes([]);
        setKeyFile(undefined);
        setBusy(false);
        return;
      }
      sessionStorage.setItem("unlock", "1");
      onCreate(result);
    } catch (e) {
      setShow(false);
      setPassword("");
      setError((e as Error).message);
      setBusy(false);
    }
  }
  function switchMode(next: boolean) {
    setUnlock(next);
    setStrokes([]);

    setHandle("");
    setKeyFile(undefined);
    setPassword("");
    setError("");
    setShow(false);
  }
  if (enrollment)
    return (
      <main className="auth">
        <div className="eyebrow">
          <span />@{enrollment.profile.handle}
        </div>
        <h1>Account created</h1>
        <p>
          {saved
            ? "Open the file you just saved to finish setup."
            : "Save your encrypted login key somewhere private. Keep it separate from your password. You won’t need to draw again."}
        </p>
        {saved && (
          <label className="filePick">
            Reopen saved key
            <input
              aria-label="Login key file"
              type="file"
              accept=".key"
              disabled={saving}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void finish(enrollment, file);
              }}
            />
          </label>
        )}
        <button
          className={saved ? "secondary" : "primary"}
          disabled={saving}
          onClick={() => saveKey(enrollment)}
        >
          {saved ? "Save another copy" : "Save private login key"}
        </button>
        {error && <p role="alert">{error}</p>}
        <small className="center">
          Keep your key separate from your password. Chat history stays on your
          device.
        </small>
      </main>
    );
  if (busy)
    return (
      <main
        className="skeleton"
        role="status"
        aria-label={unlock ? "Unlocking history" : "Protecting history"}
      >
        <div>
          <b />
          <i />
          <i />
          <i />
        </div>
        <div>
          <b />
          <i />
          <i />
        </div>
      </main>
    );
  return (
    <main className="auth">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="row between access">
          <div className="eyebrow">
            <span />
            Local profile
          </div>
          <button
            type="button"
            className="link"
            disabled={busy || saving}
            onClick={() => switchMode(!unlock)}
          >
            {unlock ? "Create profile" : "Unlock"}
          </button>
        </div>
        <h1>{unlock ? "Welcome back" : "Create your identity"}</h1>
        <p>
          {unlock
            ? "Choose your CrypChat 1.0 login key and enter your password."
            : "Draw once. Your device combines the pixels you draw, stroke timing and fresh randomness to create your login key."}
        </p>
        {!unlock && (
          <>
            <label htmlFor="handle">Your handle</label>
            <div className="field">
              <b>@</b>
              <input
                id="handle"
                autoComplete="off"
                placeholder="your_handle"
                value={handle}
                maxLength={24}
                onChange={(e) => setHandle(e.target.value.toLowerCase())}
              />
              {!unlock && (
                <button
                  type="button"
                  className="random"
                  onClick={() => {
                    setHandle(randomName());
                    setError("");
                  }}
                >
                  <Shuffle size={16} />
                  Random
                </button>
              )}
            </div>
          </>
        )}
        <label htmlFor="password">Password</label>
        <div className="field">
          <input
            id="password"
            type={show ? "text" : "password"}
            spellCheck={false}
            autoCorrect="off"
            autoComplete={unlock ? "current-password" : "new-password"}
            placeholder={unlock ? "Enter password" : "Choose a password"}
            value={password}
            maxLength={128}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button"
            className="icon"
            aria-label={show ? "Hide password" : "Show password"}
            onClick={() => setShow(!show)}
          >
            {show ? <EyeOff size={19} /> : <Eye size={19} />}
          </button>
        </div>
        {!unlock && (
          <small>
            Use 16–128 characters with uppercase and lowercase letters, a digit
            and a symbol. Never reuse a password.
          </small>
        )}
        {unlock && (
          <div className="fileRow">
            <label className="filePick">
              {keyFile ? "Key file selected" : "Choose private login key"}
              <input
                aria-label="Login key file"
                type="file"
                accept=".key"
                onChange={(e) => {
                  setKeyFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {keyFile && (
              <button
                type="button"
                className="link"
                onClick={() => setKeyFile(undefined)}
              >
                Remove
              </button>
            )}
          </div>
        )}
        {!unlock && (
          <>
            <div className="row label">
              <strong>Your drawing</strong>
              <div className="row">
                <button
                  type="button"
                  title="Undo last stroke"
                  aria-label="Undo last stroke"
                  disabled={!strokes.length}
                  onClick={() => setStrokes(strokes.slice(0, -1))}
                >
                  <Undo2 size={18} />
                </button>
                <button
                  type="button"
                  title="Clear drawing"
                  aria-label="Clear drawing"
                  disabled={!strokes.length}
                  onClick={() => setStrokes([])}
                >
                  <Trash2 size={17} />
                </button>
              </div>
            </div>
            <div className="pad">
              {!strokes.length && (
                <div className="hint">
                  <PenLine size={25} strokeWidth={1.6} />
                  Draw here
                </div>
              )}
              <svg
                viewBox="0 0 500 220"
                preserveAspectRatio="none"
                aria-label="Drawing pad"
                onPointerDown={(e) => draw(e, true)}
                onPointerMove={(e) => draw(e)}
                onLostPointerCapture={() => {
                  pointer.current = null;
                }}
              >
                {strokes.map((line, i) => (
                  <polyline
                    key={i}
                    stroke="var(--accent)"
                    strokeWidth="3.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                    points={line.map(([x, y]) => x + "," + y).join(" ")}
                  />
                ))}
              </svg>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy || saving}>
          {busy
            ? unlock
              ? "Unlocking…"
              : "Protecting history…"
            : unlock
              ? "Unlock chats"
              : "Create & continue"}
          <ArrowRight size={18} />
        </button>
        <small className="center">
          {!unlock &&
            "Save your password. There’s no reset for encrypted history."}
        </small>
      </form>
    </main>
  );
}
