# Protecting CrypChat history

See the [hosted test threat model](HOSTING.md) before enabling internet access. A hosted browser trusts its code provider with everything the client can access. The hosted relay stores routing and membership metadata in SQLite and holds queued ciphertext in memory.

Use synthetic data during development. The prototype has no independent security audit. Keep real conversations, passwords, invitations, keys and snapshots out of logs, screenshots, bug reports, analytics, repositories and public hosting.

## Storage rule for every client

Only an authenticated, encrypted snapshot may be written as chat history. Keep readable messages, drafts, passwords, drawing points, derived keys and live Signal state out of persistent application state. Never fall back to cleartext if encryption, storage or verification fails. Commit the snapshot before offering an outgoing packet. Test reads with the wrong password and corrupted data whenever the format changes.

- The [shared core](core/src/vault.rs) checks password strength locally and derives a 32-byte key using [Argon2id](https://www.rfc-editor.org/rfc/rfc9106.html#section-4) with 64 MiB, three passes, four lanes and a fresh 16-byte salt. Use a unique, long passphrase. The drawing cannot unlock history. For new accounts the core checks 16–128 characters and requires a local zxcvbn score of 4. Existing credentials remain usable. See [NIST password guidance](https://pages.nist.gov/800-63-4/sp800-63b.html) and [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). The exact threshold and work factors are project choices.
- Version 1.0 history uses CCH6, a 16-byte salt, a fresh 12-byte nonce and [AES-256-GCM-SIV](https://www.rfc-editor.org/rfc/rfc8452.html) with the format marker as associated data. History is bounded to 10,000 direct messages and 8 MiB of plaintext.
- The [web client](web/src/storage.ts) stores the sealed record and a random revision in [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API). A transaction rejects a stale revision from another tab. Only display and navigation preferences belong in localStorage and sessionStorage. Keep the app on a dedicated origin. Scripts running there can read unlocked content.
- The [Android client](android/src/main/java/chat/cryp/app/LocalHistory.kt) encrypts the sealed record again with an AES-GCM key in [Android Keystore](https://developer.android.com/privacy-and-security/keystore). It uses AtomicFile in the private [no-backup directory](https://developer.android.com/identity/data/autobackup). Keep backup exclusions and the secure window flag enabled. Device hardware determines the available key protection.
- The authenticated storage slot is SHA-256 over a domain label, the 1.0 file prefix and the login secret. Reissues share a slot. An observer can link copies and infer activity from file sizes or timestamps.

## Private login keys

At signup the shared core rasterizes each stroke separately into a temporary 500 × 220 bitmap. It interpolates between validated points and clips the inclusive outer edges. Only the pad contributes pixels. SHA3-512 combines the versioned purpose label `CrypChat/1.0/login-key`, length-prefixed original username, stroke and sample counts, coordinates, elapsed milliseconds, signed velocities, bitmap and 64 fresh bytes from the operating system or browser. This produces a 64-byte login secret. The bitmap describes the sampled path and adds no independent randomness. A stationary trace or failed random source stops signup.

The login secret and temporary Signal identity have separate purpose labels and random inputs. The app excludes the drawing from invitations, history, backups and login files. Rust clears the bitmap and parsed samples on drop. Managed runtimes may retain temporary copies in memory. Redrawing cannot replace a lost file.

Version 1.0 accepts only `crypchat-login-1.0.` files. The CCK6 wrapper uses Argon2id with the password, 64 MiB, six passes, four lanes and a fresh 16-byte salt. AES-256-GCM-SIV authenticates the encrypted 64-byte secret, account salt and username. The wrapper marker and public storage slot are associated data. A reissued key uses new wrapping randomness. Previous 1.0 copies remain valid.

The account key derives from the password, account salt and login secret using Argon2id. HKDF-SHA-256 separates the local history and backup keys. For sensitive actions the core opens the submitted file again and verifies that the resulting key decrypts a new authenticated proof from the active account.

**File theft.** Anyone who obtains the encrypted login file can test password guesses offline. Argon2id increases the cost of each attempt. It cannot prevent guessing. Use a password manager and a long, unique password, keep the file separately and avoid untrusted websites. A backup code protects only its own export. No login recovery secret or remembered login credential is stored. Old files, old history formats and old backups are rejected. Removing the readers does not revoke earlier installations or copies.

### Private groups

Group invitations carry a reusable 32-byte shared secret. Treat invitations as private keys. The owner sets the relay policy at creation. On an updated host the authenticated owner must approve the requesting device. Compare all 16 displayed hexadecimal characters in person or over another trusted channel. The host checks the full digest and excludes pending devices from send, read and fan-out. Removal revokes that bearer on this host and deletes its queue. Older hosts grant access by invitation alone. Any recipient can disclose the invitation and removal cannot change the shared secret. To rotate that secret, create a fresh group and share its invitation separately with each intended member. The relay can observe membership, delay delivery or retain copies. Local direct-chat blocking does not restrict shared groups.

The room key uses HKDF-SHA-256 with separate labels for encryption, room identification and alias lookup. AES-256-GCM-SIV encrypts signed events with a fresh random nonce and authenticates the sender alias. Sender signatures use libsignal curve keys with first-use trust per alias. This experimental group mode lacks a post-quantum handshake, forward secrecy and a reviewed membership protocol. Prior ciphertext may be readable to someone who later obtains an invite. Use synthetic test messages only.

The host drops acknowledged group copies immediately and enforces the chosen pending-message lifetime. Membership inactivity removes the host record and pending copies. It leaves the local account and all local history intact. Reopening a retained invitation can register again. The client stores group access material inside the 1.0 encrypted snapshot. Losing the host ends delivery. Exported group history excludes credentials and outbox state.

### Pairing and device access

QR and [Android NFC card emulation](https://developer.android.com/develop/connectivity/nfc/hce) transfer invitations locally. Scanning does not start a chat. NFC requires an explicit share or read action. The service requires the system binding permission and checks the device lock. Proximity and the QR checksum cannot establish identity. A group invitation carries a secret and can be copied or photographed. Use a trusted setting and compare contact fingerprints. See [device access and revocation](DEVICE_REVOCATION.md).

### Portable chat backups

Export and restore require a signed-in account, its password and a 1.0 key. A standard `.ccbackup` uses `crypchat-chats-1.0.` and CCT4. The encrypted payload contains messages and any group archives. Login material, live session keys, drafts and device preferences are excluded.

With **Require a separate backup code**, the core rechecks credentials before returning 32 fresh random bytes as a 64-digit hexadecimal code. The user saves it separately before export. HKDF-SHA-256 uses the code as salt, the account backup key as input and a dedicated context label. The resulting key protects CCT5 under `crypchat-chats-code-1.0.`. The application retains no code lookup or reset mechanism. The code cannot unlock the profile.

Restore checks size, version, account binding and authentication before merging by thread and message ID. Wrong or missing codes and foreign files fail. Existing entries take precedence. Restoring can bring back deleted messages. Backups are user-controlled files and copies can outlive local deletion.

## Local search and contact controls

The encrypted payload holds history, local group labels and contact preferences keyed by device fingerprint. The current reader accepts older message-only arrays. After a new snapshot is written, older builds cannot read the expanded payload. Update clients before opening the same history. Search uses unlocked data in memory. The clients do not submit queries to the relay.

Blocking applies to this local profile and fingerprint. A blocked packet is authenticated to keep the live session synchronized, discarded locally and acknowledged for removal from the relay. The app suppresses delivery and read receipts for those discarded messages. Unblocking cannot restore them. A new pairing creates a different fingerprint. Blocking cannot recall packets already sent. Clearing a chat removes that thread’s messages from the next local snapshot and retains its preferences. Other devices keep their own copies.

Typing signals contain an activity flag and device timestamp. The paired contact can infer when you type. The relay can observe timing and packet sizes. Draft text never enters a typing packet. Clients keep this state in memory and suppress activity for blocked fingerprints.

## Links and Android windows

Both clients treat incoming text as inert. They offer review for up to four standalone HTTPS destinations using plain DNS names. The user sees the address before opening it. The filter excludes credentials, explicit ports, numeric hosts and internationalized host labels. It cannot establish site ownership, prevent tracking or control redirects.

Android filters obscured touches on the activity and protected dialogs. On Android 12 and later these windows also request that the system hide non-system overlays. These measures reduce [tapjacking risk](https://developer.android.com/privacy-and-security/risks/tapjacking). They do not make a compromised phone safe.

## Locking and deletion

Local removal uses the existing password and login key to authenticate the active vault again. The core also checks the current username. Android serializes removal with writes, stops relay work and deletes that profile’s private file while preserving the shared Keystore key for other profiles. Web removal checks the active storage address and revision in the deletion transaction. An inactive revision must be reopened before removal. The browser notifies other tabs to check whether their own record still exists. Removal does not revoke files or delete messages from recipients or other devices.

Lock when leaving a device. Signed-in auto-lock defaults to Off, including on upgrade. Anyone with access to your unlocked device may see your chats. When enabled, a background session gets at most one minute. Setup still has a five-minute limit. Timers can be suspended, so clients recheck deadlines on return. The web app hides a background page, terminates its worker and removes the UI on lock or page departure. Android checks elapsed time including sleep, discards the prior screen state and hides the UI while a pending write finishes. A lock drops the live pairing. Unlock reopens history with a fresh device session. There is no password reset, automatic expiration or backup.

The web app asks browsers to skip translation and spelling checks on sensitive text. Android excludes sensitive inputs from autofill and requests that keyboards skip personalized learning. These are requests to the platform. Choose a trusted keyboard, browser and device. See the [privacy review](SECURITY_REVIEW.md) for test coverage and open risks.

Unlocked data can be read by a compromised device or malicious client update. Managed runtimes can retain transient copies. Copying a message deliberately sends plaintext to the system clipboard. Delete changes local history. Unsend requires delivery and cannot remove independent copies, forwarded content or screenshots. Neither action promises forensic erasure or rollback protection.

## Hosting and release

The [local browser client](web/local-client.mjs) runs on the tester’s computer. Verify the ZIP against the builder’s independent SHA-256 value before extracting and running it. The bundled manifest catches changed assets at launch. Anyone who replaces the archive and its expected digest can replace the launcher itself. Keep the builder and the relay on separate trusted systems for this protection to matter.

Only the loopback interface serves this copy. The local client verifies the supplied relay certificate, address and TLS peer, allows one fixed delivery path and returns a limited set of JSON fields. It never passes through upstream HTML, cookies, scripts, error text or redirects. Keep the local operating system, Node, browser and extensions trusted. A malicious local process could impersonate the launcher or read unlocked data. Stop on a port conflict. The direct HTTPS preview still trusts the host to deliver honest code. A compromised relay can observe routing, drop traffic or keep packets. The optional contact confirmation and its limits are unchanged.

The [Wi-Fi preview](web/lan.mjs) serves built files and an optional encrypted relay. Treat the [gateway](web/gateway.mjs) as a test service on a trusted private subnet. It uses same-origin checks, per-device and per-IP limits, and a 32-byte random bearer per pairing on Android and the web. A holder of the bearer controls that temporary inbox. Keep bearers out of invitations, URLs and logs. The relay sees paired pseudonymous addresses, traffic timing, packet sizes and network endpoints. It has no account authentication. Anyone with network access can create their own pair. See the [OWASP REST guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html) for endpoint review.

Use only [in-memory SQLite](https://www.sqlite.org/inmemorydb.html) for the local relay. Queue at most 64 packets per device and 1,024 globally. Never write bodies to disk, logs, analytics or backups. Delete each packet during its recipient’s successful acknowledgment transaction. A fetch alone must leave it queued. For history changes, the recipient acknowledges only after authentication and local storage. An authenticated typing signal can be acknowledged immediately because it updates only transient state. Do not wait for a read receipt. Only a retry digest remains for five minutes. Unacknowledged direct packets expire after five minutes by default, or at the selected limit up to 30 days. Relay registration expiry can remove them sooner. A periodic sweep removes expired rows. [SQLite secure deletion](https://www.sqlite.org/pragma.html#pragma_secure_delete) is enabled. This is logical queue deletion. It cannot guarantee physical erasure from application buffers, swap or a compromised host.

Verify the temporary certificate using the separately shared fingerprint. Treat the invitation as untrusted until you compare the server address and certificate fingerprint against the host terminal and both device fingerprints with your peer. The [Android Wi-Fi adapter](android/src/main/java/chat/cryp/app/WifiRelay.kt) scopes its trust store to one self-signed LAN leaf and keeps the [platform hostname check](https://developer.android.com/reference/javax/net/ssl/HttpsURLConnection) enabled. It accepts private IPv4 HTTPS addresses only, disables redirects and bounds requests and responses. A new certificate requires fresh invitations. For production, use a trusted domain and standard platform trust. Never expose a development server, the repository, a database, an emulator or an administrative port to serve this app.

For public deployment, ship reviewed web artifacts over trusted HTTPS with restrictive content security headers. Protect the build pipeline, separate delivery infrastructure from web hosting and keep message content out of server logs. See the [system design](HIGH_LEVEL_SYSTEM_DESIGN.md) for the proposed relay and its metadata. Use a signed release build for Android. Resolve licensing and set up private vulnerability reporting before public distribution.
