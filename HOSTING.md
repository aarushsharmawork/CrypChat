# CrypChat on Cloudflare Free

This is an invitation-only relay for synthetic beta conversations. The website is public. The browser and Android app use one HTTPS origin. The Wi-Fi mode still works separately.

## Connect a device

1. Confirm the exact workers.dev address with the operator. Open the website or install the verified Android beta.
2. Create or unlock a profile. Open Settings → Private relay. Paste the entire line from your own relay.key, including the address. Select Check access. Keep this pass separate from the login key and from the pairing invitation.
3. Start pairing on the web, exchange invitations with Android and compare fingerprints through a separate trusted channel. Locking clears the pass. Enter it again after unlocking.

## Limits and trust

Use only an account on Workers Free with the included workers.dev address, static assets, Worker rate limits and one SQLite-backed Durable Object. Leave paid upgrades, custom domains, extra services, preview URLs and telemetry off. Check [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) before deployment. The free request limits are 100,000 per day each for Workers and Durable Objects, with separate duration, CPU and database quotas. Polling and rejected requests consume capacity. On exhaustion expect interruptions until reset. Do not upgrade automatically.

The Worker checks origin, pass digest, rate and size. It forwards a digest of the temporary inbox bearer and the command to a private object. Cloudflare handles network metadata, request credentials and ciphertext. A compromised site publisher could change the web client. Use only test data. There is no independent security audit.

The object keeps encrypted delivery packets in memory. It removes a recipient's copy on acknowledgment, enforces expiration on access and periodically prunes pending packets. Restart, eviction or deployment can lose undelivered packets. Direct delivery defaults to five minutes. Each send can carry a limit of one hour, 24 hours, seven days, 15 days or 30 days. A separate direct registration can expire after 24 hours, seven days, 15 days, 30 days or 90 days without relay activity. Polling counts. Automatic uses a five-minute lease extended to cover pending sends. Registration expiry removes associated queued traffic. Local chats, login files and device passes survive. A client with valid credentials can register again. Group limits come from the invitation. SQLite stores routing identifiers, expiration times, membership approvals and revocations. A Durable Object alarm prunes expired routes even without requests. Access checks enforce the deadline if an alarm is late. Provider recovery copies of metadata can outlive deletion. Revocations persist across restarts. Capacity is 256 routes, 16 devices per room, 64 queued packets per inbox, 1024 overall and 4096 revocations.

## Operator workflow

Build with `sh scripts/build.sh web` using the [project instructions](README.md). Sign in with Wrangler and confirm the account and existing resources. Use an unused Worker name for initial setup. For updates, confirm ownership and allow queued messages to drain first.

```sh
export CRYPCHAT_SITE=https://crypchat.YOUR-SUBDOMAIN.workers.dev
node --test hosting/hosted.test.mjs
out=$(node hosting/prepare.mjs)
wrangler deploy --config "$out/wrangler.json" --dry-run
node hosting/issue.mjs
```

Replace YOUR-SUBDOMAIN with the actual lowercase namespace. Issue one pass per device. Only relay.key goes to the intended holder over a private channel. Keep the complete allowlist as a mode 600 JSON file outside public assets and Git. Its single DEVICE_HASHES property contains comma-separated device.sha256 values without spaces. Never place keys in URLs, logs or the build. Use an absolute file path.

```sh
wrangler deploy --config "$out/wrangler.json" --secrets-file "$PRIVATE_ALLOWLIST"
```

Check normal HTTPS validation, static headers, denied requests, two-way messaging, acknowledgment deletion and group approvals. For emulator tests use disposable passes in target/cf-keys/testweb/relay.key and target/cf-keys/testandroid/relay.key with the debug instrumentation installed on a dedicated emulator. Set ANDROID_SERIAL, CRYPCHAT_SITE, CRYPCHAT_TEST_HOSTED=1 and CRYPCHAT_TEST_MANAGED=1 and run `node web/android-wifi.mjs`. Remove test digests immediately afterward and confirm rejection.

To revoke a pass, deploy the complete remaining list, then check that the removed pass gets HTTP 403. For an emergency pause disable the Worker route. For rollback redeploy the last reviewed compatible code with the current allowlist and preserve the existing object binding and migration history. A pass revocation cannot recall delivered data, erase portable login files or block someone who has another valid pass.
