# CrypChat high-level system design

**Approved architecture · Android and web · Local prototype in progress**

### Implemented boundary

[Device revocation across hosts](DEVICE_REVOCATION.md) separates the implemented Wi-Fi controls from the proposed account authority. QR and Android NFC carry the same invitation as manual pairing. QR uses up to 18 frames with a 96-bit truncation of SHA-256 to detect incomplete or mixed transfers. Peer authentication stays in the existing session flow.

The first milestone uses a temporary, single-contact Rust device with [libsignal v0.110.0](https://github.com/signalapp/libsignal/tree/v0.110.0/rust/protocol). It selects the library’s ML-KEM-1024 key type and Curve25519 prekeys. The pinned library handles the handshake, message format and ratchet. Its [message encryption](https://github.com/signalapp/libsignal/blob/v0.110.0/rust/protocol/src/triple_ratchet.rs) uses AES-256-CBC and its [message authentication](https://github.com/signalapp/libsignal/blob/v0.110.0/rust/protocol/src/protocol.rs) uses HMAC-SHA-256. The WebAssembly worker and Android JNI library share the same source. Native and WebAssembly tests cover a round trip and replay rejection. This does not establish protocol assurance or production readiness.

An Android 35 ARM64 emulator and WebAssembly exchanged packets in both directions. The test checks fingerprints, replay rejection, history recovery and wrong passwords. Two Chrome tabs on the same origin can discover one another through BroadcastChannel. Browsers and the Android activity exchange encrypted messages and receipts automatically through the local Rust relay. The two-way Chrome and emulator test verifies server deletion before viewing, read status and Android history after unlock. Both clients keep a manual fallback. There is no durable offline queue.

### Optional private relay over the internet

The [hosted test path](HOSTING.md) sends the compiled browser app from Cloudflare static assets. Web and Android use the same workers.dev origin. A device pass authorizes the edge request. A different temporary bearer selects the inbox. The Worker forwards the bearer digest and command to one private Durable Object. SQLite holds only routing, approvals and revocations. Queued ciphertext stays in memory until acknowledgment, expiry or restart. The local Wi-Fi relay continues to use Rust. Neither the local TLS certificate trust rules nor message encryption change. Removing a pass stops future requests with that pass. It does not identify the owner of an account or revoke login keys across hosts.

### Private group delivery in the Wi-Fi beta

The [shared room code](core/src/vault/rooms.rs) handles a separate group mode. The owner confirms the local password and 1.0 key file before creating a group. Its private invitation conveys the shared secret, group name, owner address, policy and host certificate. A member signs each event using a separate per-room key. The first valid signing key seen for a username is pinned locally. The core checks the signature, sender sequence and room-specific alias before applying a message or reaction. The local encrypted snapshot contains the signing key, invitation, bearer and pending sends. A chat backup contains the transcript and reactions only.

1. The first registration binds the group to the owner's authenticated inbox and fixed expiry choices. Recipients use independent inbox tokens. They remain pending until the authenticated owner approves a specific device. Owners can remove individual memberships and discard their pending deliveries. The host gets opaque identifiers, traffic timing, membership relationships and expiry limits.
2. The sender stores the encrypted outgoing packet in the local vault before sending it. The Rust relay transaction inserts one queue row for every other approved member. It rolls back the batch if a queue is full.
3. Each open group polls its own inbox. The client authenticates the event, persists its encrypted snapshot, then acknowledges its copy. A duplicate sequence does not create another message. The host removes that recipient’s ciphertext. Other recipients still have independent copies.
4. The host sweeps expired rows. Undelivered copies expire after 1 hour, 24 hours, 7 days, 15 days or 30 days. Inactive memberships expire after 24 hours, 7 days, 15 days, 30 days or 90 days. Owner expiry clears the host membership list and pending deliveries. A retained invitation can still be reused. Closing the host loses the in-memory queue and changes its certificate.

The group protocol uses a shared symmetric key and separate signatures. It lacks the direct Signal session’s hybrid handshake, forward secrecy, independently authenticated membership changes and automatic key rotation. The updated relay enforces membership revocation within that host. It requires independent review. Sender status in groups covers local pending sends. Delivered and seen ticks apply to direct chats.

### Local history and delivery today

```mermaid
flowchart TD
    UI["React or Compose · unlocked view"] <-->|"commands and results"| Core["Rust · WASM worker or JNI"]
    Core -->|"password and key sealed snapshot"| Store{"Device"}
    Store -->|"IndexedDB transaction"| Web["Browser origin"]
    Store -->|"Keystore AES-GCM and AtomicFile"| Android["Private no-backup directory"]
    Core -->|"encrypted packet after local save"| Transfer["Wi-Fi relay, local tabs or manual transfer"]
    Transfer --> Peer["Paired client"]
    Host["Wi-Fi HTTPS preview"] -->|"built page and assets"| Browser["Browser client"]
```

The [storage rules](SECURITY.md) apply to both clients. The 1.0 login key and password unlock saved messages on both clients. Direct pairing keys stay in memory. A lock, reload or process loss ends the session and requires new invitations. Optional manual verification resets with the pairing. Saved conversations survive a normal lock. Device history has no automatic expiry or remote recovery. One active peer can receive messages, replies and reactions. Sender checks restrict edits and unsends. A local delete changes only the device snapshot.

### Local login and chat organization

For the private beta, the browser loads its application from a [local launcher](web/local-client.mjs) on loopback. The tester checks the ZIP digest through an independent channel. The launcher checks the bundled asset hashes, keeps verified files in memory and pins a single private HTTPS relay using the supplied public certificate. Only delivery commands and replies cross the proxy. Invitations identify the Wi-Fi relay. IndexedDB belongs to the local browser origin. The direct LAN preview is a separate compatibility path that trusts the web host with client code.

[Profile creation](README.md#private-login-key) validates the username, password and drawing before exposing a download. Both clients stage the new account locally. A separate completion screen lets the user save and reopen the same key before writing the local record. The Rust core traces stroke segments into a 500 × 220 bitmap. SHA3-512 mixes the pad pixels, ordered samples, timing, velocity, initial username and 64 fresh random bytes into a 64-byte login secret. Argon2id takes the password, login secret and profile salt to derive a 32-byte account key. The drawing is used once and excluded from storage. The CCH6 record contains the encrypted username, messages and preferences.

The 1.0 file wraps the login secret, account salt and username with AES-256-GCM-SIV. The wrapping key uses Argon2id with six passes and its own salt. A stolen login file permits offline guesses. The local account key uses three passes and the decrypted secret as a separate Argon2id input. HKDF-SHA-256 derives distinct keys for snapshots and backups. No login code is generated or stored.

The core accepts one format for login and local history. Setup commits only after reopening the saved file. Existing 1.0 installations use their local username. A fresh installation uses the name from the file and starts with an empty history. Earlier preview files are unsupported.

Pairing invitations carry an optional public username. It supplies the avatar initial and display name. A live rename sends an encrypted profile event when connected by Wi-Fi or browser tab. A recipient updates that fingerprint’s local thread and messages. This changes no identity keys. A name is a self-asserted label. Optional fingerprint matching in the contact profile records a local decision for the current pairing.

[Local chat backups](README.md#back-up-and-restore-chats) contain encrypted messages and group archives. Export and import in Settings recheck the current password and key. Standard exports use CCT4. The optional CCT5 path reauthenticates before showing a new 256-bit backup recovery code. This code enters a separate HKDF step and is required only for that backup. Restore authenticates before merging, skips duplicates and preserves account settings and live pairings. Android applies its Keystore wrapper on save. The relay receives no files.

Both Settings screens expose the same privacy notice and authenticated local profile deletion. Removal is serialized with storage updates, then the active session closes. The browser checks the saved revision and Android removes only the selected private file. Exports and other devices have independent lifetimes.

### Session lifetime

The lock deadline covers sign-in and unfinished setup. For signed-in sessions, the default is manual locking. Backgrounding shortens an enabled deadline. Clients check elapsed time on return so delayed timers cannot grant a new session. Browser lock closes the worker and unmounts the interface before reloading. Android clears the current screen and resets the shared core after any pending commit. See [the privacy review](SECURITY_REVIEW.md) for limits.

### Typing indicators

Profiles are local to an installation or browser origin. See the [storage table](README.md#where-profiles-and-messages-live) for the current stores. PostgreSQL and Valkey belong to the proposed hosted architecture.

1. A change to a nonempty draft schedules the first signal after 200 ms. Further edits during continuous typing refresh it at most once per 1.6 seconds. The client stops after 2.4 seconds without input. Sending a message or edit also ends the indicator.
2. The Rust device accepts only start or stop and supplies its own timestamp. It encrypts that state as a Signal event for the paired contact. Both clients use the existing packet transport. Manual mode skips this event.
3. The receiver authenticates the packet, ignores blocked activity and suppresses starts with a clock difference of 4.5 seconds or more. A local 4.5-second timeout covers lost stops. A large clock difference can suppress the indicator.
4. Neither client saves a typing event in history or sends a delivered or seen receipt for it. The Wi-Fi recipient acknowledges the authenticated event for queue removal. The same five-minute maximum relay lifetime applies to undelivered ciphertext. Older builds may reject this event, so update both clients before pairing.

### Delivery and read receipts

The optional LAN host serves a fixed build and a same-origin [exchange API](relay/openapi.json) to the selected private subnet. The Node HTTPS gateway sends validated requests to a Rust process over private pipes. The [Rust queue](relay/src/inbox.rs) uses a disposable in-memory SQLite database. Each device generates its own temporary bearer. The web invitation includes its public inbox address, Signal invitation, HTTPS origin and public certificate. Android replies with its public inbox address and Signal invitation. Bearers stay out of the invitations. Sending requires both inboxes to select each other. An address is a routing identifier. Always verify both Signal fingerprints separately.

The web client requests the public leaf certificate through a same-origin HEAD request to the preview root. Android checks the private numeric address, port, certificate validity, signature and IP subject alternative name before showing the relay details. Its per-pairing TLS socket factory uses a separate trust store and the platform hostname verifier. The phone contacts the relay when the user chooses Start chat. No installation-wide trust change is needed.

1. The sender commits local history, then transmits a Signal packet. The server applies the selected direct delivery limit at acceptance, defaulting to five minutes with a maximum of 30 days. Receiving clients fetch one pending packet at a time.
2. The recipient authenticates the packet, applies the event and commits the encrypted snapshot. A failed write prevents acknowledgment. Each successful local commit triggers a device-authorized acknowledgment. Only the recipient can remove its packet.
3. The acknowledgment transaction deletes the ciphertext immediately and records a retry digest for five minutes. Reading never gates this deletion. An expiry sweep runs every five seconds and before requests. A restart drops the queue.
4. Separate encrypted delivery and seen events update the sender’s ticks. The web app waits for a visible message in the focused conversation. Android observes visible rows in the active Compose list and checks activity and window focus. A message in a hidden chat can be delivered without being marked seen. Receipts never trigger further receipts. A delayed status cannot downgrade seen. A peer can misreport viewing and a lost receipt can leave a tick pending. Saved history remains on both endpoints.

Android serializes JNI changes and Keystore writes under one mutex. A single coroutine drains the encrypted outbox in order and polls the inbox. A lost acknowledgment is retried with its saved ID. Locking cancels the network job, drops the bearer and clears the volatile outbox. Disconnects, background suspension or an app restart can interrupt delivery.

#### Future deployment

For a future public web host, isolate the built assets on a dedicated HTTPS origin with a trusted certificate. Keep the source tree, build credentials, local profiles and databases outside the web root. Review code updates as part of the trust boundary because the page handles unlocked content.

## Hosted beta under load

The free deployment has a single SQLite-backed Durable Object. Its in-memory queue indexes packets by recipient and message ID. Direct reads and acknowledgments use those indexes. No packet body is written to SQLite. A request checks the next scheduled expiry before reading. A durable alarm handles idle registrations without polling. The Wi-Fi build uses in-memory SQLite with indexed deadlines and cascading deletes. Neither store provides the Redis wire protocol.

The edge checks the request shape synchronously. It awaits rate limits, hashes and storage operations without blocking other clients. The object computes packet IDs before entering the synchronous membership, capacity and queue mutation step. A group send either fits all recipients or fails before enqueueing. Clients retry with delays. Local tests fill 256 registrations and 1,024 copies, reject additional traffic and drain each inbox in order. This checks correctness at the configured bounds. Internet throughput needs separate load testing.

For higher traffic, partition by a stable pair or room identifier so a transaction never spans shards. An authenticated gateway must bind each bearer to its shard. Use a bounded connection pool per process. For Valkey, co-locate each room’s idempotency keys, pending ciphertext and expiry index in one hash slot on a dedicated memory-only delivery cluster with persistence disabled. Use a separate cache for presence and directory data. Keep authoritative approvals outside the cache. Atomically check capacity and insert recipient copies with absolute deadlines. Remove copies and index entries together on acknowledgment. Limit purge batches, reject expired reads independently and back off on saturation. Use expiring counters for per-device and IP throttles. Fail closed on authorization or limiter failure. Keep push notifications and backup work off the delivery path. This scale-out design requires separate infrastructure.

## Target architecture

The remaining sections describe the proposed hosted service. Hosted accounts, persistent delivery across host restarts, managed membership, automatic account deletion and hosted backups remain outside the Wi-Fi beta.

CrypChat would keep readable conversations on participants’ devices. A Rust service would handle accounts, public key discovery, delivery and expiry. Users could save a separate encrypted archive before their history disappears.

## Approved starting decisions

| Decision | Proposed starting point | Consequence |
| --- | --- | --- |
| Clients | Kotlin with Jetpack Compose and React with TypeScript | Native Android interactions and a browser client sharing one Rust security core, subject to a portability test. |
| Service | Rust, Tokio and Axum with PostgreSQL and Valkey | A stateless gateway and a worker can scale separately. PostgreSQL owns durable state. Valkey accelerates delivery. |
| Privacy | Hide content from the service. Allow the minimum directory and routing data below. | Handles are searchable. The service can observe who communicates and when. Hiding the social graph would require a different design. |
| Groups | Start with up to 32 accounts and 3 devices per account, with a separate encrypted envelope per destination device. | Simple removal and offline delivery at the cost of linear upload and storage. Revisit limits after measurement. |
| Lifecycle | Shortest applicable message timer wins. Default to 24 hours for messages and 30 days for inactivity. Treat months as fixed 30-day intervals. | Later changes cannot revive messages. Personal exports can outlive server copies. |
| First environment | Local development only, no paid resources. Simulate 1,000 concurrent sockets and bursts of 100 logical sends per second. | These are test targets. Hosting provider, region, monthly cap and uptime objective remain open before deployment. |
| Backups | Local files first, then a user-authorized Google Drive adapter. | Drive requires registered OAuth clients. No credentials or cloud project are needed for design review. |

Approval covers the starting choices above, the access matrix below and a local prototype. The first milestone tests whether a maintained hybrid protocol works on both platforms. Public release, licensing and paid infrastructure remain separate decisions.

## Components and trust boundaries

```mermaid
flowchart LR
    subgraph Devices["Participant devices"]
        Android["Android · Compose"] --> Core["Shared Rust core per device"]
        Web["Web · worker"] --> Core
        Core <--> Vault["Encrypted local history and keys"]
    end
    Core -->|"Encrypted archive"| Backup["User file or Google Drive"]
    Core <-->|"HTTPS and WSS"| Edge["Gateway"]
    subgraph Service["Private service network"]
        API["Rust API and sockets"] --> DB[("PostgreSQL")]
        API <--> Cache[("Valkey")]
        Jobs["Delivery and expiry workers"] <--> DB
        Jobs --> Cache
    end
    Edge <--> API
    Jobs -->|"Wake-up only"| Push["Push provider"]
```

Each device has its own core and vault. The service never receives the drawing, private keys, backup recovery secret, readable messages, reactions, group titles, bios or message search terms. Store private profile fields as encrypted content for authorized contacts. Push alerts reveal no sender name or preview.

The PostgreSQL box represents one transaction boundary for authorization, envelopes and outbox records. For the local prototype, keep that instance out of physical backup archives. Evaluate a separate, allowlisted logical export for account recovery with deletion reconciliation before enabling any server backup. This trades recovery of undelivered messages for tighter retention control.

**Visible to the service** are public handles, opaque account and device identifiers, public keys, password verifiers, session records, membership and roles, routing identifiers, ciphertext sizes, timestamps and expiry settings. Network endpoints also see IP addresses. A conventional password login exposes the password transiently to the authentication service over TLS. Never persist it. Describe this model as end-to-end encryption of content. A literal zero-knowledge service would need a separate proposal for discovery, authentication and routing.

A compromised endpoint or maliciously updated web client can read unlocked content. A dishonest directory can misrepresent a first contact. Provide out-of-band fingerprint or QR verification and block unexpected key replacements until acknowledged. A recipient can keep a copy independently of any timer.

## Identity and encryption

1. **Create an identity on the device.** Sample drawing coordinates, timing and velocity locally. Mix a length-delimited encoding with a fresh, secret 256-bit OS or browser CSPRNG contribution using SHA3-256 and a versioned purpose label. Use the result as identity seed material only through a reviewed key-generation interface. Abort on randomness failure. Discard the drawing and intermediate buffers as far as the platform permits. A simple drawing must be safe and redrawing it cannot recover an account.
2. **Separate identity from discovery.** Derive a stable fingerprint from the public identity key. Register a distinct normalized, unique handle with a database uniqueness constraint. The Random action suggests a new handle and retries collisions. Rate-limit authenticated prefix lookup and return only public fields. A handle change must never silently change a contact’s identity.
3. **Establish sessions asynchronously.** Evaluate an independently reviewed hybrid protocol with signed device prekeys and one-time keys for offline starts. Target X25519 and [ML-KEM-1024](https://csrc.nist.gov/pubs/fips/203/final), then ratcheted authenticated encryption with [ChaCha20-Poly1305](https://www.rfc-editor.org/rfc/rfc8439.html) where the protocol supports it. Follow the selected implementation’s exact suite, framing, key schedule and nonce rules. Reject unsupported versions and silent classical fallback. Bring any suite change back for review.
4. **Verify the protocol before adoption.** [PQXDH](https://signal.org/docs/specifications/pqxdh/) and the [Triple Ratchet](https://signal.org/docs/specifications/doubleratchet/) are evaluation references. PQXDH still uses classical authentication. Hybrid confidentiality alone cannot justify a claim of post-quantum authentication. Never substitute a different KEM into an existing protocol without review.
5. **Keep state distinct per device.** Require fresh authentication and approval by an existing trusted device to link another. Show the new fingerprint, rotate the device roster and stop future delivery to revoked devices. Store encrypted state under Keystore-protected keys on Android and in an encrypted browser vault with a locally unlocked key. A login alone cannot recover private history.

**Portability evidence.** The same Rust source builds for a browser worker and an Android JNI library. Current checks cover the [RFC 7748 X25519 vector](https://www.rfc-editor.org/rfc/rfc7748.html#section-5.2), rejected identity replacements, invalid invitations, tampering, reordered delivery, two-way exchange and replay. Chrome tests cover two tabs, inert text, manual transfer with clipboard access blocked and a narrow viewport. Remaining work includes full protocol vectors, process recovery, resource profiling on physical devices and review of [libsignal’s distribution terms](https://github.com/signalapp/libsignal).

## Sending a message

```mermaid
sequenceDiagram
    participant Alice as Sending device
    participant API as Rust service
    participant DB as PostgreSQL
    participant Worker as Outbox worker
    participant Bob as Recipient device
    Alice->>Alice: Encrypt and persist outgoing state
    Alice->>API: Envelopes, roster version and retry ID
    API->>DB: Check membership and commit envelopes with outbox
    DB-->>API: Committed ID and expiry
    API-->>Alice: Accepted
    Worker->>DB: Claim unexpired delivery work
    Worker-->>Bob: Wake connected device via Valkey and socket
    Bob->>API: Sync from last acknowledged cursor
    API-->>Bob: Authorized, unexpired ciphertext
    Bob->>Bob: Authenticate, decrypt and deduplicate
    Bob->>Bob: Commit encrypted local history
    Bob-->>API: Acknowledge saved envelope
    API->>DB: Delete ciphertext for this destination immediately
    Bob-->>Alice: Encrypted delivery receipt via service
    Bob-->>Alice: Encrypted seen receipt when viewed
```

- Save outgoing ciphertext, its unique event ID and ratchet state atomically before network I/O. A retry resends identical bytes. The service rejects conflicting reuse of an ID. Show pending, accepted and delivered separately.
- For groups, use a verified, versioned roster. Include the conversation, author device, roster version and event identity in authenticated context supported by the protocol. Encrypt to current devices including the sender’s other devices. Reject stale rosters on commit and refresh before resending. A new member receives future messages only. Remove access to pending group deliveries on departure.
- Replies, edits, reactions and deletions are authenticated events. Clients verify author permissions and references. An edit cannot extend the original expiry. Retraction cannot erase a recipient’s independent copy.
- Persist the outbox in the same transaction as the message. Workers publish opaque wake-ups after commit. Offline clients and clients that miss a wake-up reconcile using indexed, bounded cursor pages. Check authorization and expiry again at read time.

## Work on the request path and in the background

| Work | Execution and reason |
| --- | --- |
| Validation, authorization, timer selection and version checks | Complete before accepting a change. Keep CPU work bounded and use asynchronous database I/O. |
| Password hashing and verification | Await a bounded blocking pool with memory and concurrency limits. Login depends on the result and Tokio workers must stay responsive. |
| Client encryption, decryption, local search and backup streaming | Run off the UI thread. Serialize updates per session to prevent concurrent ratchet writes. |
| Live connections and persistence | Multiplex sockets with Tokio. Use bounded queues and connection pools. Acknowledge a send only after commit. |
| Fan-out, push and purge | Run idempotent jobs in bounded batches. Retry transient failures with capped backoff and jitter. Alert on exhausted work and keep payloads out of dead-letter records. |

Use a separate Valkey cache for short-lived presence leases, rate limits, directory caching and wake-ups. Invalidate cached directory entries on change. Keep credentials, messages and authorization decisions out of that cache. If Valkey fails, preserve cursor sync and restrict traffic where rate limits cannot be enforced. Apply deadlines, slow-consumer disconnects and overload responses with retry guidance. Scale on active sockets, pool wait time, outbox age and purge lag.

## Access and account security

Approved access matrix. Deny every unlisted operation. No global administrator or server-side conversation export is proposed.

| Caller | Allowed target and scope |
| --- | --- |
| Anonymous client through the edge | Signup and login only, subject to per-IP and per-account limits. |
| Authenticated device | Minimal handle lookup, public prekey lookup, own socket and authorized inbox. |
| Current conversation member | Send and fetch permitted events. Edit or withdraw own messages. |
| Group owner or delegated group administrator | Manage only that group’s membership and settings after fresh authentication. Only the owner can transfer ownership or delete the group. |
| Account owner with fresh authentication | Change credentials, handle or timers, link or revoke devices, initiate backup export or restore and delete the account. |
| Edge identity | Reach the internal API only. Check audience and caller identity for protected traffic. |
| API and worker identities | Separate minimum database grants and Valkey namespaces. Only delivery workers reach approved push endpoints. Only health probes reach internal health and readiness endpoints. |
| User’s device with OAuth consent | Read or write selected encrypted Drive files directly. No Drive access for the service. |

Enforce authorization in services using verified account and device identity. Recheck permissions on socket events and subscriptions. Require [fresh authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) for sensitive actions with a single-use, short-lived grant bound to the action, target, session and device. Protect local vault operations with a separate unlock. A modified client with plaintext access can still copy it.

- Use 16–128 characters and a local strength check at signup. Encourage long passphrases. Keep passwords on the client. A full breached-password blocklist is future work.
- Start with [RFC 9106’s memory-constrained Argon2id profile](https://www.rfc-editor.org/rfc/rfc9106.html#section-4) of 64 MiB, three passes, four lanes, a fresh 16-byte salt and a 32-byte output. Benchmark under concurrent login load and version parameters for rehashing.
- Use short-lived, revocable sessions. Protect web cookies with Secure, HttpOnly and SameSite, enforce CSRF and WebSocket origin checks and store mobile tokens in protected storage. Rotate sessions after credential changes. Keep secrets out of URLs.
- Separate transport, services and data access. Maintain OpenAPI and versioned socket schemas. Reject unknown fields, malformed headers, oversized payloads and unbounded lists. Use parameterized queries and allowlisted response fields.
- Treat even successfully decrypted text as untrusted. Use [plain text rendering](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html), never raw HTML, evaluated templates or shell interpolation. Restrict origins and outbound destinations. Apply HSTS, nosniff and a restrictive CSP. Allow [WASM compilation](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src) only where required, without enabling general JavaScript evaluation.

## Expiry and deletion

The beta removes only inactive relay registrations and their queued copies. Web and Android Settings control new direct sends and the current direct registration. An open connection polling the relay counts as activity. The user's local encrypted history, credentials and backups are independent of these timers. The group creator controls group limits. A month is 30 days.

### Future centralized service policies

The shared core checks direct edit and unsend requests against the original local timestamp on both sides. It rejects outgoing requests outside the window and consumes late incoming updates without changing the original. That allows delivery acknowledgments and subsequent packets to proceed. Clocks and receipt times can differ. Group pins are local state in the encrypted vault and generate no network event.

| Policy | Choices in the settings screen | Enforcement |
| --- | --- | --- |
| Message lifetime | 1 hour, 24 hours, 7 days, 15 days, 1 month | Compute one UTC deadline at acceptance from the shortest member or conversation setting, capped at 30 days. Changes apply to future sends. |
| Account inactivity | 24 hours, 7 days, 15 days, 1 month, 3 months | Count from the last authenticated foreground interaction. Background refresh, socket heartbeats and push delivery do not count. Warn before a shorter setting takes effect. |

If Alice selects seven days and Bob selects one hour, a message accepted at 14:00 UTC expires for both at 15:00 UTC. A device connecting at 15:01 cannot fetch it, even if a purge worker is offline. Explain the effective timer before sending.

1. Delete each destination envelope as soon as its authorized device acknowledges storage. Apply the timer as an upper bound on unacknowledged packets and a separate deadline on local history. Store timezone-aware deadlines and index expiry, device cursors, normalized handles and inactivity deadlines. Use the authoritative database clock. Exclude expired records from every read, retry, notification and reconnect path. Devices enforce the same deadlines on cached history and clear expired search entries.
2. Run a continuous purge worker with a one-minute sweep target. Claim batches safely across replicas, delete expired envelopes, references, receipts and outstanding jobs, and measure the oldest overdue row. Recheck activity under a lock before deleting an account. Reject expired sessions and accounts even before cleanup finishes.
3. Revoke sessions and prekeys, remove directory entries and memberships, invalidate presence and delete owned delivery data. For an inactive sole group owner, freeze privileged changes until a previously designated successor accepts ownership. An account deletion cannot retract previously delivered copies from other people.
4. Separate ephemeral delivery storage from long-lived backups. Disable payload archiving and snapshots for that storage. Bound replication and recovery-log lifetimes and keep message bodies out of logs, caches, push and job queues. Apply deletion records and expiry filters before any recovered system serves traffic.

**Release condition.** Access cutoff, row deletion and physical erasure are distinct. [PostgreSQL recovery logs](https://www.postgresql.org/docs/current/continuous-archiving.html) and storage replicas need a verified retention policy. Test outages, restore and media disposal before advertising permanent erasure. If physical erasure at the exact deadline is required, resolve the storage architecture before implementation.

## Personal backups and recovery

The following proposal extends the [current local backup](README.md#back-up-and-restore-chats) with independent recovery credentials, streaming and cloud storage.

After fresh authentication and local unlock, stream selected, unexpired history into a versioned authenticated archive on the device. Use a reviewed streaming encryption format and an independent random recovery key, displayed separately for safekeeping. Authenticate the manifest, ordering and end of stream. Exclude live ratchet state, login tokens and device signing keys. Avoid plaintext temporary files.

Offer **Download Backup** and **Upload/Restore Backup** through a common file interface. Add Google Drive using per-file [drive.file authorization](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) after OAuth setup. Providers can see file metadata and encrypted bytes. Disconnecting Drive revokes access and leaves the user’s files under their control.

Restore into an isolated local archive after checking account binding, version, size, integrity and duplicates. Reject the whole import on corruption or an incorrect key. Never roll back live sessions or upload expired history to the relay. Explain before export that archives survive expiry and account deletion. Losing the recovery key makes an archive unreadable. Restoring history does not restore an account or establish trust in a new device.

## Interaction and performance criteria

The [web tests](web/tests/chat.spec.ts) exercise the browser UI. The [Wi-Fi test](web/lan-test.mjs) interrupts requests in Chrome. The [Android scenario](android/src/androidTest/java/chat/cryp/app/WifiScenario.kt) drives the activity and its model on an emulator, including pin, block, lock, unlock, unblock and local clear. The [core tests](core/tests/vault.rs) check enforcement, persistence and late events. Animation descriptions below identify what to inspect visually. The tests do not rate motion quality.

| Interaction | Current behavior | How to check |
| --- | --- | --- |
| Color palette | Settings applies Blue or the original Green throughout the UI, including the wave and glass menu. The browser and Android store only the display choice in local preferences. | Switch palette, change brightness and reopen the app. Neither choice changes chat data. |
| Toggle squash | The theme control stretches and settles. | Switch light and dark. Web tests check the theme change. |
| Hold for actions | Tap a bubble to open the action menu. Long press and secondary click remain available. Only selecting an emoji can add or remove a reaction. Available actions depend on ownership and pairing. Delete and unsend have separate confirmations. | Web tests cover the hold menu. Keyboard and direct menu options remain available. Tap an emoji once to react. Hold Reply, Edit or the final deletion button until the progress fill completes. Keyboard activation is supported in the browser. |
| Pill glide | The highlight moves between All and Groups. | Group a chat from the contact menu and check that it remains grouped after unlock. |
| Skeleton handoff | Placeholder rows appear during unlock and longer searches. | Observe a cold unlock. Android placeholder rows pulse while loading. |
| Origin-aware menus | Contact and message menus scale from the pointer or touch position. | Open the name and the three dots from opposite ends of the header. Keyboard access uses a fallback origin. |
| Search expand | The magnifying glass expands the field from the right of Chats and focuses it. | Web tests compare heights, find a nearby tab and jump to a saved message. |
| Liquid reactions | A muted emoji fills with color under a moving wave over 1.12 seconds. Each reaction animates independently. | Tap a live bubble, choose an emoji and change it. Inspect both themes. |
| Prefetch | Hover, focus or touch prepares an unlocked thread in memory. | Inspect the web thread cache or Android entries on touch. No remote profile request is needed. |
| Optimistic updates | A web draft can appear immediately. Committed sends, edits and reactions appear locally before relay confirmation. | The Wi-Fi test interrupts a send and checks the visible bubble before retry. Storage failures stop transmission. |
| Streaming search | Local contact matches appear first. Message matches arrive in groups of up to 128 scanned entries. Changing the query cancels stale work. | Search a long history, switch filters and select a hit. There is no public user directory. |
| Retry countdown | Temporary relay failures show time remaining and Retry now. | The Wi-Fi test checks a retry carries identical ciphertext. Permanent errors and storage failures require attention. |
| Scroll position | Web preserves offsets between threads and anchors older pages to the first message. Android uses a lazy list and saved position. | The 63-message web test checks incoming messages while scrolled up, navigation, loading earlier and search jumps. Check Android scrolling separately on hardware. |

### Observed on the local build

The desktop sidebar shows the current handle and Settings above Chats. The web layout switches to one pane at 800 CSS pixels. The composer stayed visible without horizontal overflow at widths of 320, 390, 800, 801, 1024 and 1470 pixels. A separate 135-message check produced one match, then two across batches. Changing the query replaced those results, and selecting the oldest hit scrolled directly to it.

Chrome recorded the theme squash, filter glide, skeleton sweep, search expansion and reaction reveal. The contact menu’s measured origin matched the pointer position. The browser suite checks reduced motion after changing theme, filter and search focus. The Android emulator check covers the activity and saved preferences. Physical touch, large text, on-screen keyboards and frame timing at 60 or 120 Hz still need device testing.

## Verification and release sequence

1. **Prove portability.** Compare native and WASM results against published test vectors. Exercise cross-platform sends, wrong keys, replay, device replacement, membership changes, archive truncation and damaged state. Obtain independent protocol review before handling real secrets.
2. **Deliver a vertical slice.** Register two devices on separate accounts, verify identities, send offline, reconnect, deduplicate a retry and observe expiry. Test each route for success, invalid input, unauthorized access and an edge case. Include hostile text in handles, group names, bios and restored messages.
3. **Exercise failure paths.** Test every timer at the boundary, concurrent inactivity and login, worker crashes, stale memberships, cache loss, revoked devices and recovery from backups. Measure p95 and p99 acceptance and delivery latency, queue depth, memory and purge lag under the proposed load.
4. **Review operations.** Map tests to the [OWASP Top 10](https://owasp.org/Top10/2025/0x00_2025-Introduction/). Pin dependencies and builds, review licenses and provenance, scan releases for secrets and test rollback. Use bounded, redacted structured logs with correlation IDs, actionable client errors, internal liveness and dependency readiness probes, graceful drain and retry limits.
5. **Before any hosted rollout**, approve the provider, region, uptime, cost ceiling, access map and retention evidence. Review an infrastructure-as-code plan with private data services, authenticated service identities, TLS, encryption at rest, managed secrets, edge protection, scale limits and rollback. Provisioning and publication are separate decisions.
