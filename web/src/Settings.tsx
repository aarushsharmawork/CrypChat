import { useEffect, useRef, useState } from "react";
import { authorize, hosted } from "./relay";
import {
  Ban,
  ChevronRight,
  UserRound,
  HardDriveDownload,
  HardDriveUpload,
  KeyRound,
  ShieldCheck,
  Trash2,
  Lock,
  Moon,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { animateFrom, title, type Row } from "./Directory";
import { request, type Snapshot } from "./device";
import {
  backupPrefix,
  codedBackupPrefix,
  loginPrefix,
  change,
  readLoginKey,
  removeProfile,
  type Profile,
} from "./storage";

export type Theme = {
  dark: boolean;
  green: boolean;
  setGreen: (value: boolean) => void;
  setDark: (value: boolean) => void;
  lock: () => void;
};
type SavePicker = (options: {
  suggestedName: string;
}) => Promise<{ createWritable(): Promise<FileSystemWritableFileStream> }>;

export async function saveFile(file: string, ext: "key" | "ccbackup") {
  const prefix = ext === "key" ? loginPrefix : backupPrefix;
  if (
    !file.startsWith(prefix) &&
    !(ext === "ccbackup" && file.startsWith(codedBackupPrefix))
  )
    throw Error("Unrecognized encrypted file. Nothing was saved.");
  const name = "crypchat-" + crypto.randomUUID().slice(0, 8) + "." + ext;
  const picker = (window as Window & { showSaveFilePicker?: SavePicker })
    .showSaveFilePicker;
  if (picker) {
    const destination = await picker.call(window, { suggestedName: name });
    const stream = await destination.createWritable();
    try {
      await stream.write(file);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  } else {
    const anchor = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob([file], { type: "application/octet-stream" }),
    );
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
function RestoreChats({
  restored,
}: {
  restored: (snapshot: Snapshot) => void;
}) {
  const [source, setSource] = useState<File>();
  const [key, setKey] = useState<File>();
  const [password, setPassword] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [backupCode, setBackupCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  async function restore() {
    if (!source || !key || !password) return;
    setWorking(true);
    try {
      if (source.size > 12 * 1024 * 1024)
        throw Error("Choose a chat backup smaller than 12 MiB.");
      const result = await change("restore_chats", {
        file: await source.text(),
        backup_code: needsCode ? backupCode : undefined,
        password,
        key_file: await readLoginKey(key),
      });
      restored(result);
      setMessage(
        result.added === 0
          ? "Chats are already up to date."
          : result.added === 1
            ? "Restored 1 message."
            : "Restored " + result.added + " messages.",
      );
      setSource(undefined);
      setNeedsCode(false);
      setBackupCode("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setWorking(false);
      setPassword("");
      setKey(undefined);
    }
  }
  return (
    <div className="keySetup">
      <h4>Restore chats</h4>
      <p>
        Choose an encrypted chat backup from this account. Missing messages will
        be added, including any you deleted since the backup. Your current
        messages and settings stay in place.
      </p>
      <label className="filePick">
        {source ? "Backup selected · Change" : "Choose chat backup"}
        <input
          type="file"
          accept=".ccbackup"
          aria-label="Encrypted backup file"
          disabled={working}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            setSource(undefined);
            setNeedsCode(false);
            setBackupCode("");
            setMessage("");
            e.target.value = "";
            if (file)
              try {
                const header = await file.slice(0, 32).text();
                if (
                  !header.startsWith(backupPrefix) &&
                  !header.startsWith(codedBackupPrefix)
                ) {
                  setMessage("Choose a CrypChat 1.0 chat backup.");
                  return;
                }
                setNeedsCode(header.startsWith(codedBackupPrefix));
                setSource(file);
              } catch {
                setMessage("Could not read the backup.");
              }
          }}
        />
      </label>
      {needsCode && (
        <label>
          Separate backup code
          <input
            className="field"
            type="password"
            autoComplete="off"
            maxLength={96}
            value={backupCode}
            onChange={(e) => setBackupCode(e.target.value)}
          />
        </label>
      )}
      <label>
        Current password
        <input
          className="field"
          type="password"
          autoComplete="current-password"
          maxLength={128}
          disabled={working}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <label className="filePick">
        {key ? "Key selected · Change" : "Choose private login key"}
        <input
          aria-label="Restore login key"
          type="file"
          disabled={working}
          onChange={(e) => {
            setKey(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      <button
        className="primary"
        disabled={
          !source || working || !key || !password || (needsCode && !backupCode)
        }
        onClick={restore}
      >
        Import messages
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function AccountAction({
  handle,
  rename,
  portable,
  remove,
  updated,
}: {
  handle: string;
  rename: boolean;
  portable: boolean;
  remove?: () => void;
  updated?: (name: string, invite: string) => void;
}) {
  const [name, setName] = useState(handle);
  const [extra, setExtra] = useState("");
  const [coded, setCoded] = useState(false);
  const generating = coded && !extra;
  const [saved, setSaved] = useState(false);
  const [password, setPassword] = useState("");
  const [key, setKey] = useState<File>();
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  async function submit() {
    if (!key) return;
    setWorking(true);
    setMessage("");
    try {
      const data = {
        handle: rename ? name : "",
        password,
        key_file: await readLoginKey(key),
      };
      if (generating) {
        const result = await request("new_backup_code", JSON.stringify(data));
        setExtra(result.backup_code);
        return;
      }
      if (remove) {
        await removeProfile(handle, password, data.key_file);
        remove();
        return;
      }
      if (rename) {
        const result = await change("rename", data);
        updated?.(result.username, result.invitation);
      } else if (portable) {
        const { file } = await request("portable_key", JSON.stringify(data));
        await saveFile(file, "key");
        setMessage("Use this key with your password on a new device.");
      } else {
        const { file } = await request(
          "backup",
          JSON.stringify({ ...data, backup_code: extra || undefined }),
        );
        await saveFile(file, "ccbackup");
        setExtra("");
        setCoded(false);
        setSaved(false);
        setMessage(
          "Backup exported. Keep all credentials separate from the backup.",
        );
      }
    } catch (e) {
      setMessage(
        e instanceof DOMException ? "File not saved." : (e as Error).message,
      );
    } finally {
      setWorking(false);
      if (!generating) setPassword("");
    }
  }
  return (
    <div className="keySetup">
      <h4>
        {remove
          ? "Delete local profile"
          : rename
            ? "Change username"
            : portable
              ? "Portable login key"
              : "Back up chats"}
      </h4>
      <p>
        {remove
          ? "This permanently deletes @" +
            handle +
            " and its chats from this browser. Back up first if needed. Other devices, recipients, key files and backups keep their copies. Your portable key can still open an empty profile."
          : rename
            ? "Your login key stays the same. Names are shared in pairing invitations."
            : portable
              ? "Confirm your password and login key to save another copy. Existing 1.0 copies stay valid."
              : "Export encrypted messages. On another device, sign in with your login key and password, then choose Settings → Restore chats."}
      </p>
      {rename && (
        <input
          className="field"
          autoComplete="off"
          spellCheck={false}
          placeholder="New username"
          aria-label="New username"
          value={name}
          maxLength={24}
          onChange={(e) => setName(e.target.value.toLowerCase())}
        />
      )}
      <input
        type="password"
        className="field"
        aria-label="Current password"
        autoComplete="current-password"
        spellCheck={false}
        placeholder="Current password"
        value={password}
        maxLength={128}
        disabled={working}
        onChange={(e) => {
          setPassword(e.target.value);
          setExtra("");
          setSaved(false);
        }}
      />
      <label className="filePick">
        {key ? "Key selected · Change" : "Choose private login key"}
        <input
          disabled={working}
          aria-label="Confirm login key"
          type="file"
          accept=".key"
          onChange={(e) => {
            setKey(e.target.files?.[0]);
            setExtra("");
            setSaved(false);
          }}
        />
      </label>
      {!rename && !portable && !remove && (
        <>
          <label className="row">
            <input
              type="checkbox"
              disabled={working}
              checked={coded}
              onChange={(e) => {
                setCoded(e.target.checked);
                setExtra("");
                setSaved(false);
              }}
            />
            Require a separate backup code
          </label>
          {extra && (
            <>
              <p>
                Save this backup recovery code separately. Losing the code makes
                this backup unreadable.
              </p>
              <code aria-label="New backup code" className="backupSecret">
                {extra}
              </code>
              <label className="row">
                <input
                  type="checkbox"
                  checked={saved}
                  onChange={(e) => setSaved(e.target.checked)}
                />
                I saved this backup code separately
              </label>
            </>
          )}
        </>
      )}
      <button
        className={remove ? "primary erase" : "primary"}
        disabled={
          working ||
          !key ||
          !password ||
          (rename && name === handle) ||
          (!!extra && !saved)
        }
        onClick={submit}
      >
        {remove
          ? "Delete profile and chats"
          : rename
            ? "Save username"
            : portable
              ? "Save portable login key"
              : generating
                ? "Generate backup code"
                : "Save encrypted backup"}
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}

function RelayAccess() {
  const [status, setStatus] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        pending.current?.abort();
        const controller = new AbortController();
        pending.current = controller;
        const field = e.currentTarget.elements.namedItem(
          "pass",
        ) as HTMLInputElement;
        const value = field.value;
        field.value = "";
        setStatus("Checking access…");
        try {
          const valid = await authorize(value, controller.signal);
          if (!controller.signal.aborted)
            setStatus(
              valid
                ? "Access granted until you lock this tab."
                : "Check the pass and site address with your host.",
            );
        } catch {
          if (!controller.signal.aborted)
            setStatus("Could not reach the relay. Try again.");
        }
      }}
    >
      <h4>Private relay</h4>
      <p>
        Use the device pass from your host. Keep it separate from chat
        invitations. Locking clears it.
      </p>
      <label>
        Relay pass
        <input
          name="pass"
          type="password"
          autoComplete="off"
          required
          maxLength={192}
        />
      </label>
      <button className="primary" type="submit">
        Check access
      </button>
      <p role="status">{status}</p>
    </form>
  );
}
export function AccountHeader({
  theme,
  profile,
  rows = [],
  busy,
  unblock,
  restored,
  updated,
}: {
  theme: Theme;
  profile?: Profile;
  restored?: (snapshot: Snapshot) => void;
  updated?: (name: string, invite: string) => void;
  rows?: Row[];
  busy?: boolean;
  unblock?: (row: Row) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<
    | "main"
    | "relay"
    | "blocked"
    | "backup"
    | "name"
    | "key"
    | "restore"
    | "remove"
  >("main");
  const blocked = rows.filter((r) => r.blocked);
  return (
    <header>
      {profile && <strong className="username">@{profile.handle}</strong>}
      <button
        className="icon"
        aria-label="Settings"
        title="Settings"
        onClick={(e) => {
          const el = dialog.current!;
          const b = e.currentTarget.getBoundingClientRect();
          el.showModal();
          animateFrom(
            el,
            e.detail
              ? [e.clientX, e.clientY]
              : [b.left + b.width / 2, b.bottom],
          );
        }}
      >
        <Settings size={21} />
      </button>
      <dialog
        className="settingsPanel"
        aria-label="Settings"
        ref={dialog}
        onClose={() => setPanel("main")}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <div className="row between">
          {panel === "main" ? (
            <h3>Settings</h3>
          ) : (
            <button className="link" onClick={() => setPanel("main")}>
              Back to settings
            </button>
          )}
          <button
            className="icon"
            aria-label="Close settings"
            onClick={() => dialog.current?.close()}
          >
            <X size={19} />
          </button>
        </div>
        {panel === "relay" && profile && hosted ? (
          <RelayAccess />
        ) : panel === "blocked" ? (
          <>
            <h4>Blocked contacts</h4>
            {!blocked.length && <p>No blocked contacts.</p>}
            {blocked.map((row) => (
              <div key={row.id} className="settingRow">
                <strong>{title(row)}</strong>
                <button
                  className="link"
                  disabled={busy}
                  onClick={() => unblock?.(row)}
                >
                  Unblock
                </button>
              </div>
            ))}
          </>
        ) : panel === "restore" && restored ? (
          <RestoreChats restored={restored} />
        ) : panel === "backup" ||
          panel === "name" ||
          panel === "key" ||
          panel === "remove" ? (
          <AccountAction
            key={panel}
            handle={profile!.handle}
            rename={panel === "name"}
            portable={panel === "key"}
            remove={panel === "remove" ? theme.lock : undefined}
            updated={(name, invite) => {
              updated?.(name, invite);
              dialog.current?.close();
            }}
          />
        ) : (
          <>
            <div className="settingRow">
              <span>Appearance</span>
              <div className="switch" role="group" aria-label="Theme">
                <button
                  title="Light theme"
                  aria-label="Light theme"
                  aria-pressed={!theme.dark}
                  onClick={() => theme.setDark(false)}
                >
                  <Sun size={17} />
                </button>
                <button
                  title="Dark theme"
                  aria-label="Dark theme"
                  aria-pressed={theme.dark}
                  onClick={() => theme.setDark(true)}
                >
                  <Moon size={17} />
                </button>
              </div>
            </div>
            <div className="settingRow">
              <span>Palette</span>
              <div className="switch palette" role="group" aria-label="Palette">
                <button
                  aria-pressed={!theme.green}
                  onClick={() => theme.setGreen(false)}
                >
                  Blue
                </button>
                <button
                  aria-pressed={theme.green}
                  onClick={() => theme.setGreen(true)}
                >
                  Green
                </button>
              </div>
            </div>
            {profile && (
              <label className="settingRow">
                Undelivered direct messages
                <select
                  defaultValue={localStorage.directTTL ?? "300"}
                  onChange={(e) => {
                    localStorage.directTTL = e.target.value;
                  }}
                >
                  <option value="300">5 minutes (default)</option>
                  <option value="3600">1 hour</option>
                  <option value="86400">24 hours</option>
                  <option value="604800">7 days</option>
                  <option value="1296000">15 days</option>
                  <option value="2592000">1 month (30 days)</option>
                </select>
              </label>
            )}
            {profile && (
              <>
                <label className="settingRow">
                  Remove inactive direct registration
                  <select
                    defaultValue={localStorage.relayIdle ?? "0"}
                    onChange={(e) => {
                      localStorage.relayIdle = e.target.value;
                    }}
                  >
                    <option value="0">Automatic</option>
                    <option value="86400">24 hours</option>
                    <option value="604800">7 days</option>
                    <option value="1296000">15 days</option>
                    <option value="2592000">1 month (30 days)</option>
                    <option value="7776000">3 months (90 days)</option>
                  </select>
                </label>
                <small>
                  Delivery clears the server copy. Inactivity starts when this
                  device stops contacting the relay. Expiry clears pending
                  messages and keeps your local chats. Automatic keeps the route
                  for five minutes or until pending messages expire.
                </small>
              </>
            )}
            <label className="settingRow">
              Auto-lock
              <select
                defaultValue={localStorage.sessionLock ?? "0"}
                onChange={(e) => {
                  localStorage.sessionLock = e.target.value;
                  window.dispatchEvent(new Event("crypchat-lock-change"));
                }}
              >
                <option value="0">Off</option>
                <option value="30">30 seconds</option>
                <option value="60">1 minute</option>
                <option value="300">5 minutes</option>
              </select>
            </label>
            <label className="settingRow">
              <input
                type="checkbox"
                defaultChecked={localStorage.quickLock === "on"}
                onChange={(e) => {
                  localStorage.quickLock = e.target.checked ? "on" : "off";
                }}
              />
              Lock after 10 seconds away when auto-lock is on
            </label>
            <a
              className="settingRow"
              href="/privacy.txt"
              target="_blank"
              rel="noopener noreferrer"
            >
              <ShieldCheck size={18} />
              Privacy and data
              <ChevronRight size={16} />
            </a>
            {profile && (
              <>
                {hosted && (
                  <button
                    className="settingRow"
                    onClick={() => setPanel("relay")}
                  >
                    <KeyRound size={18} /> Private relay{" "}
                    <ChevronRight size={16} />
                  </button>
                )}
                <button
                  className="settingRow"
                  onClick={() => setPanel("blocked")}
                >
                  <Ban size={18} /> Blocked contacts <ChevronRight size={16} />
                </button>

                <button
                  className="settingRow"
                  disabled={busy}
                  onClick={() => setPanel("name")}
                >
                  <UserRound size={18} />
                  Change username
                  <ChevronRight size={16} />
                </button>
                <button
                  className="settingRow"
                  disabled={busy}
                  onClick={() => setPanel("backup")}
                >
                  <HardDriveDownload size={18} />
                  Back up chats
                  <ChevronRight size={16} />
                </button>
                <button
                  className="settingRow"
                  disabled={busy}
                  onClick={() => setPanel("restore")}
                >
                  <HardDriveUpload size={18} />
                  Restore chats
                  <ChevronRight size={16} />
                </button>
                <button
                  className="settingRow"
                  disabled={busy}
                  onClick={() => setPanel("key")}
                >
                  <KeyRound size={18} />
                  Portable login key
                  <ChevronRight size={16} />
                </button>
                <button
                  className="settingRow danger"
                  disabled={busy}
                  onClick={() => setPanel("remove")}
                >
                  <Trash2 size={18} />
                  Delete local profile
                  <ChevronRight size={16} />
                </button>
                <button className="settingRow" onClick={theme.lock}>
                  <Lock size={18} />
                  Lock
                </button>
              </>
            )}
          </>
        )}
      </dialog>
    </header>
  );
}
