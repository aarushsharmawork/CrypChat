# Device access across CrypChat hosts

**Design proposal.** The current apps run without a central account. This document describes a future opt-in service. The Wi-Fi controls below already work with the updated relay. Existing installations and offline files stay local.

## What works on one updated Wi-Fi host

A relay authenticates a random bearer and identifies its holder by a digest. A group uses a distinct bearer per membership. The host keeps this data in memory. A device entry represents a specific membership or pairing, not the physical phone.

* A group owner registers first. Each additional device is pending. It can request access but cannot send, poll or collect messages until the owner approves its device code. Compare the displayed 16 hexadecimal characters through a separate trusted channel. The application sends the full identifier for the selected request to the host. The host verifies the authenticated owner, room and requested device in a single transaction.
* A pending request has a five-minute lifetime. A client that stays open may apply again. A group has at most 16 entries including pending requests. Decline unknown requests. Removal discards the device queue and denies the old bearer for this host process. A fresh bearer requires approval.
* Either direct participant can disconnect. Only a reciprocal peer is revoked along with the caller. Both queues are discarded and the two bearer identifiers are retired until host shutdown. At the revocation limit the operation fails without committing partial changes.
* The host cannot erase delivered data. It does not rotate an invitation secret. A removed member can still read ciphertext obtained elsewhere under the old group key. Create a new group and privately distribute its invitation only to retained members. A dishonest host or a stolen owner credential defeats host-only admission. Older hosts have no approval check.

## Proposed trust boundary

An owner enrolls an account explicitly. A random service account ID is unrelated to the display name. Each installation creates its own non-exportable signing credential where supported and registers a separate messaging identity and public prekeys. Keep the installation credential outside chat backups. Use established platform authentication and a reviewed proof-of-possession library. Evaluate browser authenticator synchronization before treating a credential as bound to one device.

An enrollment requires an existing active owner's approval of a short-lived single-use challenge bound to the service origin, new public key, account, approving device and expiry. QR or NFC conveys the challenge reference. Both screens display the same candidate identifier. A copied contact invitation, password, login file or chat archive alone grants no server access. First enrollment creates a separate online account. Never auto-claim existing display names.

The authority stores account IDs, the account generation, active and revoked device public keys, membership versions, public prekeys and a bounded revocation log. Do not upload drawings, backup codes, login files, message bodies, private keys or clear contact labels. Keep infrastructure logs free of bearer tokens and enrollment codes. Publish a metadata retention policy before enrolling users.

## Interfaces and consistency

| Operation | Checks and effect |
| --- | --- |
| POST /enrollments | Authenticate the initiating device, bind a one-use challenge to its key and expire it after two minutes. Rate-limit by account and source. |
| POST /enrollments/{id}/approve | Require fresh owner authentication and device proof. Atomically consume the challenge, add the device and increment the account generation. |
| GET /devices | Show the owner's active installations and last activity, with local device names. Never expose tokens. |
| POST /devices/{id}/revoke | Require fresh owner authentication, expected generation and an idempotency key. Deny self-removal of the final owner until a recovery method is confirmed. |
| POST /authorize | Only mutually authenticated participating hosts may ask about a device, destination, action and membership version. Deny an inactive device or stale generation. |
| GET /events | Hosts resume from a durable sequence number. A gap requires a fresh authenticated snapshot before service resumes. |

Commit revocation, an incremented generation, invalidated refresh credentials, removed public prekeys, changed membership versions and a durable invalidation event in one transaction. Serialize conflicting enrollment, send and revoke decisions for the same device. Each participating host must check authority status immediately before allowing a new session, prekey lookup, delivery or queue read. Reject requests when the authority is unavailable. A stale cache or an unexpired token must never authorize delivery on its own.

Hosts close affected streams, discard undelivered copies and acknowledge the event idempotently. Show revocation as pending until participating hosts acknowledge or are decommissioned. A host coming back online must resynchronize before serving. Already released bytes and independent offline hosts remain outside this guarantee.

## Messaging and recovery

Keep the existing hybrid direct handshake. Require reviewed [post-quantum session establishment](https://signal.org/docs/specifications/pqxdh/) for new device sessions and refuse classical-only fallback. For future managed groups, use a verified versioned roster and separately encrypt to each authorized device through the maintained session library. Bind the membership version to authenticated message content. On removal, stop sending with the stale roster, invalidate affected sessions and establish fresh sessions for remaining devices. A new member gets no old messages by default. Keep the current shared-secret groups in a distinctly labeled legacy mode until that migration is verified.

If every device is lost, require a separately enrolled recovery method, revoke all prior device sessions and notify remaining recovery channels. Keep account recovery separate from decrypting backups. Local history can still be imported offline by its owner. A remote revocation cannot render a stolen offline backup unreadable.

## Gates before activation

1. Test two independent hosts and two physical devices. Revoke during send, polling, network loss and recovery. Check lost acknowledgments, event replay, duplicate requests, stale generations and conflicting admin actions.
2. Verify that a removed device receives no new packets, including after restart or partition. Verify that existing signed-in devices cannot silently re-enroll it.
3. Test QR and NFC in both directions with two real phones, screen lock, backgrounding, expired offers, accessibility services and overlays. Exercise denied camera access and manual fallback.
4. Have an independent reviewer assess the identity service, session library integration, group migration, backups and host implementation. Publish results and remediation status before enabling managed accounts.
