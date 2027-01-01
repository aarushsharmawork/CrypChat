# Free hosted test for CrypChat 1.0

The private repository contains source only. Pushing a commit does not publish a website. The Wi-Fi beta works independently. Keep hosted testing to synthetic profiles until the [release checks](RELEASE.md) pass.

## Cost and trust

Use a [workers.dev address](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) such as `https://crypchat.sample.workers.dev` with your own account subdomain. No domain purchase or inbound internet port is required. The example address is for tests. Browser history is scoped to the exact site. Changing addresses requires signing in again and importing any saved chats in Settings.

Use the [Workers Free plan](https://developers.cloudflare.com/workers/platform/pricing/). Static assets bypass the Worker. Its dynamic request allowance is 100,000 per day across the account. Each idle direct conversation polls about once per 4.5 seconds per device after a brief fast period. Two continuously connected clients would use roughly 38,400 polls per day. Groups, active chats, retries and rejected requests add traffic. Stop inviting devices well before the cap. An attacker can exhaust it. Set usage alerts and keep paid upgrades disabled.

[Workers VPC](https://developers.cloudflare.com/workers-vpc/platform/pricing/) is free during open beta. Check pricing again before use and stop if free access ends. Run the relay on an existing computer or an available [Oracle Always Free VM](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm). Use only eligible capacity and storage. Free instances may be reclaimed. Never fall back to paid resources. An existing host still needs power and connectivity.

The site serves executable code, including the code that opens your local history. Compromise of the site or a publishing account could expose secrets. Use hardware-backed sign-in for operators and independently verify release artifacts. Cloudflare terminates HTTPS, checks the pass, sees the inbox bearer, timing, network address and encrypted traffic, and can interfere with delivery. The private gateway sees the inbox bearer and ciphertext. Neither receives login files or passwords in the intended flow. Verify contact fingerprints separately. There is no guarantee against an actively compromised client.

## Prepare a separate test environment

1. Build with `sh scripts/build.sh web` as described in the [README](README.md). Build the native relay on its own host with `cargo build --locked --release -p crypchat-relay`. Use a patched Node runtime with built-in SQLite. Keep OS security updates enabled and review Node, Rust dependencies and the tunnel client separately.
2. Set `CRYPCHAT_SITE` to the exact HTTPS workers.dev origin without a trailing slash on the build and gateway machines. Use an operator-managed secret store to generate one 32-byte random gateway secret encoded as 64 lowercase hex characters. Mount it as a read-only file named `gateway` in the gateway process's `CREDENTIALS_DIRECTORY`. Supply the same value as the Worker secret `GATEWAY_KEY`. Keep it out of shell arguments, logs, the build folder and app bundles.
3. Run `node hosting/relay.mjs` as a dedicated unprivileged service. Its HTTP listener binds only to 127.0.0.1 on `CRYPCHAT_PORT` (default 8788). The Rust child uses pipes and in-memory SQLite. Keep inbound firewall ports closed. Do not tunnel the Wi-Fi preview, a developer server or the project tree.
4. Use a [private VPC Service](https://developers.cloudflare.com/workers-vpc/get-started/) with an outbound tunnel on the same machine. Bind only the HTTP service at 127.0.0.1 and the chosen port. No public tunnel hostname is needed. Keep tunnel credentials separate. Set `CRYPCHAT_VPC_ID` to that service ID for packaging only.
5. Run `node hosting/prepare.mjs`. This generates a fresh directory inside `target` containing reviewed asset types, response headers, a Worker and its configuration. From that output directory, use Wrangler 4.177.0 with `wrangler deploy --dry-run` to inspect bindings and assets without publishing. Verify the site, service ID, account, free quota and test-only scope before approving any live changes. Do not publish the checkout or all of `target`.

## Device access

Run `node hosting/issue.mjs` once per test device with the correct `CRYPCHAT_SITE`. The private output directory contains two owner-readable files. Give the contents of `relay.key` only to the intended tester over an authenticated private channel. Keep it out of QR invitations and issue reports. Store the contents of `device.sha256` in the Worker secret `DEVICE_HASHES` as a comma-separated list of authorized digests without spaces. Keep a private record of which digest to remove for each device. The operator must provision the Worker secrets separately from the build.

After profile unlock, open **Settings → Private relay**, paste the complete site-bound pass and choose **Check access**. Repeat on each device. The app clears the pass on lock. The Android app uses system HTTPS for exactly the origin authorized by the pass. LAN invitations continue to require the pinned preview certificate. Exchange invitations and verify fingerprints as usual. The pass is separate from the login key and optional backup code.

The pass is a transferable bearer credential. Removing its digest blocks subsequent hosted requests using that pass once the change propagates. This does not erase history, invalidate the login key, prevent access via another approved pass, or cancel requests already accepted. See [account revocation design](DEVICE_REVOCATION.md). For a leaked pass, remove it and issue a replacement. For gateway credential compromise, stop ingress, rotate both ends and revalidate.

## Verification and shutdown

Run `sh scripts/build.sh check` after building. The tests use a local substitute for the private tunnel, a real Rust queue and an intercepted browser origin. Before a hosted trial verify an authorized exchange on physical Android and web, rejection after revocation, header and redirect handling, quota alerts, deletion on acknowledgment, interruption and rollback on the actual free service. Avoid logging request headers, bodies and full URLs. Monitor aggregate errors and rate limits only.

To pause, block access at the Worker and leave the gateway running while deciding how to handle pending delivery. A relay restart discards pending packets and pairing state. Preserve the last reviewed Worker bundle for rollback and check that its pass allowlist remains current. Keep the separate Wi-Fi host unchanged.
