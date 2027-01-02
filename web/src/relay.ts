// The invitation contains only the public inbox address. The bearer stays in this tab.
function hex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
const delay = (ms: number) =>
  new Promise((resolve) => window.setTimeout(resolve, ms));
export const hosted =
  /^https:\/\/crypchat\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.workers\.dev$/.test(
    location.origin,
  );
let deviceKey = "";
export function clearAccess() {
  deviceKey = "";
}
export function accessHeaders(): Record<string, string> {
  if (!hosted) return {};
  if (!deviceKey) throw Error("Open Settings and add your relay pass.");
  return { "X-CrypChat-Device": deviceKey };
}
export async function authorize(pass: string, signal: AbortSignal) {
  const [origin, key, extra] = pass.trim().split(" ");
  if (
    !hosted ||
    origin !== location.origin ||
    extra !== undefined ||
    !/^[a-f0-9]{64}$/.test(key)
  )
    return false;
  const response = await fetch("/v1/access", {
    method: "POST",
    headers: { "X-CrypChat-Device": key },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (response.status !== 204 || signal.aborted) return false;
  deviceKey = key;
  return true;
}
export async function previewCertificate() {
  if (hosted) return { origin: location.origin, leaf: "webpki1" };
  const response = await fetch("/", {
    method: "HEAD",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(5000),
  });
  const local =
    location.protocol === "http:" && location.hostname === "127.0.0.1";
  const origin = local
    ? response.headers.get("X-CrypChat-Relay")
    : location.origin;
  // A plain development server only supports tabs and manual transfer.
  if (local && !origin) return null;
  if (
    !origin ||
    new URL(origin).origin !== origin ||
    !origin.startsWith("https://")
  )
    throw Error("Invalid Wi-Fi relay.");
  const leaf = response.headers.get("X-CrypChat-Certificate");
  if (!response.ok || !leaf || !/^[\w-]{128,2048}$/.test(leaf))
    throw Error("Reload the Wi-Fi preview to get a fresh invitation.");
  return { leaf, origin };
}
const offline =
  "Wi-Fi delivery interrupted. Check the network and pair again if the session expired.";
type Request =
  | { op: "open"; peer: string; idle?: number }
  | { op: "send"; packet: string; ttl?: number }
  | { op: "disconnect" }
  | { op: "next" }
  | { op: "ack"; id: string };
type Reply = { ready: boolean; id?: string; packet?: string };
export class Relay {
  constructor(private readonly report: (seconds: number | null) => void) {}
  private waits = new Map<() => void, number>();
  private generation = 0;
  retryNow() {
    for (const resume of [...this.waits.keys()]) resume();
  }
  cancelPending() {
    this.generation++;
    this.retryNow();
  }
  private wait(seconds: number) {
    return new Promise<void>((resolve) => {
      const update = () =>
        this.report(this.waits.size ? Math.min(...this.waits.values()) : null);
      const resume = () => {
        clearInterval(tick);
        this.waits.delete(resume);
        update();
        resolve();
      };
      const tick = window.setInterval(() => {
        if (seconds > 0 && --seconds === 0) resume();
        else {
          this.waits.set(resume, seconds);
          update();
        }
      }, 1000);
      this.waits.set(resume, seconds);
      update();
    });
  }
  private token = hex(crypto.getRandomValues(new Uint8Array(32)));
  private queue = Promise.resolve();
  private stop = new AbortController();
  async address() {
    return hex(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(this.token),
        ),
      ),
    );
  }
  private async request(
    body: Request,
    generation = this.generation,
    transient = false,
  ): Promise<Reply> {
    const deadline = Date.now() + 240000;
    for (let attempt = 0; Date.now() < deadline; attempt++) {
      if (this.stop.signal.aborted) break;
      if (body.op === "send" && generation !== this.generation)
        throw Error("Pending delivery cancelled.");
      try {
        const response = await fetch("/v1/exchange", {
          method: "POST",
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + this.token,
            ...accessHeaders(),
          },
          signal: AbortSignal.any([
            this.stop.signal,
            AbortSignal.timeout(transient ? 1500 : 5000),
          ]),
          body: JSON.stringify(body),
        });
        if (response.ok) return await response.json();
        if (transient) break;
        if (response.status === 429) {
          await this.wait(10);
          continue;
        }
        if (response.status < 500) break;
      } catch {
        if (this.stop.signal.aborted) break;
      }
      if (transient || this.stop.signal.aborted) break;
      await this.wait(Math.min(10, 2 ** (attempt + 1)));
    }
    throw Error(offline);
  }
  send(packet: string, transient = false) {
    const generation = this.generation;
    const queued = Date.now();
    const ttl = transient ? 300 : Number(localStorage.directTTL);
    const next = this.queue.then(async () => {
      if (transient && Date.now() - queued > 1500) return;
      await this.request(
        {
          op: "send",
          packet,
          ...([3600, 86400, 604800, 1296000, 2592000].includes(ttl)
            ? { ttl }
            : {}),
        },
        generation,
        transient,
      );
    });
    this.queue = next.catch(() => {});
    return next;
  }
  async revoke() {
    const result = await this.request(
      { op: "disconnect" },
      this.generation,
      true,
    );
    if (result.ready !== false) throw Error(offline);
    this.close();
  }
  close() {
    this.stop.abort();
    this.cancelPending();
  }
  async listen(
    peer: string,
    ready: (value: boolean) => void,
    receive: (packet: string) => Promise<boolean>,
    fail: (message: string) => void,
  ) {
    const signal = this.stop.signal;
    let saved: string | undefined;
    let active = -1;
    let idle = 0;
    while (!signal.aborted) {
      try {
        const policy = Number(localStorage.relayIdle) || 0;
        if (active !== policy) {
          await this.request({
            op: "open",
            peer,
            ...(policy ? { idle: policy } : {}),
          });
          active = policy;
        }
        const next = await this.request({ op: "next" });
        if (signal.aborted) return;
        ready(next.ready);
        if (next.packet && next.id) {
          idle = 0;
          if (saved !== next.id) {
            if (!(await receive(next.packet))) {
              ready(false);
              fail(
                "Could not save this packet. Delivery paused. Check storage and pair again.",
              );
              return;
            }
            saved = next.id;
          }
          // The saved ID also lets us retry a lost ACK without decrypting twice.
          await this.request({ op: "ack", id: next.id });
          saved = undefined;
        } else await delay(hosted && ++idle > 6 ? 4500 : 700);
      } catch {
        if (signal.aborted) return;
        ready(false);
        active = -1;
        fail(
          hosted
            ? "Relay unavailable. Check your relay pass in Settings and try again."
            : offline,
        );
        await this.wait(10);
      }
    }
  }
}
