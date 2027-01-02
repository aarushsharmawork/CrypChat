# CrypChat 1.0

CrypChat is an Android and web prototype for encrypted direct conversations and invite-only groups over Wi-Fi or a private hosted relay. Both apps use the same Rust core. They store history encrypted with a password and private login key on the device and keep the active pairing in memory.

**Use test data only.** This build has no independent security review. Read the [privacy review](SECURITY_REVIEW.md), [storage rules](SECURITY.md), [system design](HIGH_LEVEL_SYSTEM_DESIGN.md) and [file guide](FILE_GUIDE.md) before contributing. The design distinguishes implemented features from future services.

## Optional hosted test

The [free hosting guide](HOSTING.md) covers the separate workers.dev build, Cloudflare Durable Object and per-device relay passes. The default Wi-Fi preview remains local. No paid domain is required. A source push does not activate any hosted service.

## Private Wi-Fi beta

Start with [the host release checklist](RELEASE.md) and [tester guide](BETA.md). The private test APK installs separately as CrypChat 1.0. Check [the shared data notice](web/public/privacy.txt) before testing. The host serves it at `/privacy.txt` and the Android app includes an offline copy.

**Settings → Delete local profile** requires your current password and key. It removes the selected profile and its history at this browser origin or Android installation. Other devices, recipients, saved keys and backup files remain separate. The login file and password can still create an empty profile. Back up first if needed.

## Where profiles and messages live

There is no central account database in this build. A login key identifies the profile. A portable key and password can open the same account on another device. Usernames are display names and can repeat. Devices do not sync history.

| Component | Storage | Contents |
| --- | --- | --- |
| Browser | IndexedDB database `crypchat`, store `sealed` | An encrypted snapshot and revision per local profile, scoped to the site address and browser profile |
| Android | App-private no-backup vault files | Encrypted snapshots with an additional encryption key held in Android Keystore |
| Wi-Fi host | In-memory SQLite | Temporary device pairings, pending encrypted packets and short-lived retry digests |

Three animated dots appear above the composer while your contact types in a paired Wi-Fi or same-browser chat. The bubble clears on send, when they erase the draft or after a pause. Draft text stays on the device. Use current versions on both ends and pair again after updating. Manual packet transfer has no live indicator.

## Chat between Android and the web

For camera pairing, select **Pair over Wi-Fi → Show QR** and **Scan QR** on the other device. Scan the reply back. Android phones can exchange invitations over NFC. For two phones, first select the web host using **Use host only for two phones**. See [pairing steps](BETA.md#pair-by-qr-or-nfc). No external QR service receives the invitation.

On an updated host, **End chat → Revoke this pairing** removes both ends of a confirmed direct pairing and their pending deliveries. **Settings** offers 30-second, one-minute and five-minute inactivity locks plus a ten-second background option. These preferences apply to this browser or installation. [Cross-host account revocation](DEVICE_REVOCATION.md) is a proposed service.

Start the [Wi-Fi preview](#share-the-preview-over-wi-fi) and install the [Android app](#android). Keep the computer and phone on the same trusted network. For the beta use the [verified local web client](BETA.md#before-you-start). It uses the HTTPS address printed by the host for delivery. The development preview on port 4173 only supports local tabs and manual transfer.

1. Create or unlock a local profile on each device. On desktop, the Chats sidebar replaces the sign-in artwork. Select **New chat** if needed.
2. On the web, open **Pair over Wi-Fi** and select **Copy Wi-Fi invitation**. Transfer that invitation privately to your phone and choose **Paste Wi-Fi invitation** in CrypChat.
3. Compare the relay address and SHA-256 certificate fingerprint shown on Android with the host terminal. Select **Copy Wi-Fi reply**. Paste the reply into **Their Wi-Fi invitation** on the web and select **Check Wi-Fi invitation**.
4. Choose **Start chat** on Android. The conversation shows **Encrypted** once connected. Tap the contact’s name or initial to open **View fingerprint**. Compare both codes with your contact through an independent trusted channel before sending sensitive content. **Fingerprints match** is optional and records your confirmation for this session only.
5. Use **Send** on either device. Messages, reactions, edits, unsends and receipts now transfer automatically. Keep both apps unlocked. A lock, reload or new pairing requires fresh invitations. Restarting the relay also changes its temporary certificate.

## Chat controls

In direct chats, select a quoted reply to jump to its original. You have 15 minutes to edit and 24 hours to unsend. In Group details, pin a group on this device. If a message includes a supported HTTPS address, choose **Review** to see the destination. Only **Open site** hands it to your browser or another app.

The web header shows your username. On Android, tap your initial in the upper left to open Settings. When locked, the button shows a generic profile icon. Use **Settings → Change username** and confirm your password and key. A connected, unblocked Wi-Fi or tab peer receives the change through the encrypted session. Future invitations include the new name. Older disconnected histories keep the last known name. An unnamed older contact appears as **Private chat**. Update both clients before exchanging invitations.

Open **Settings** for appearance, blocked contacts, backups and lock. Under **Palette**, choose **Blue** for the white and navy experiment or **Green** for the original colors. Each device remembers this choice separately from light or dark mode. On a phone, open **Chats**. Select the magnifying glass beside **Chats** to expand search. Select a result to jump to the message. The browser also finds nearby tabs before pairing.

Select the contact’s name or initial to find **End chat** and the optional fingerprint check. **Pin chat** moves it up the list. **View fingerprint** shows its full identifier. **Block** stops sending and discards new messages from this fingerprint. Open **Settings → Blocked contacts** and select **Unblock** to resume. A fresh pairing has a different identity. **Clear all messages** asks for confirmation and removes this thread’s messages only on this device. Its pin and block settings remain.

### Private group conversations

Open **Chats → Groups → Create group**. On Android use a current Wi-Fi pairing or paste a web Wi-Fi invitation to select the host. Pick the limits for undelivered messages and inactive memberships. Confirm your login key and password. Use **Group details → Copy private invitation** and share it through a trusted private channel. Ask each person to choose **Groups → Join group**. Anyone with the invitation has the shared secret. Updated hosts also require the owner to approve each device in **Group devices**. Compare the full device code privately before approving it. Confirm removal to revoke one device and clear its pending deliveries. This does not change the shared key. Create a fresh group to rotate the key. Older hosts accept anyone with the invitation. Keep it out of public channels.

Members who have joined can return to that group on the same installation while the same host is running. Open the group to send or collect queued messages. Search messages by author or text. Select a message and tap an emoji to react. Tap the same emoji again in the picker to remove it. The group uses your username at join time. Names must be distinct inside a group. Group history transfers through Settings without the invitation or signing key. See [the group limits](SECURITY.md#private-groups) before testing.

### Local folders

Choose **Add to group** from a contact menu and enter a name. Use the same name for other chats to collect them under **Groups**. **Change group** moves or removes one chat. Group names stay in your encrypted profile. Each conversation remains one-to-one.

For temporary Wi-Fi failures, wait for the countdown or choose **Retry now** while the session is open. Review the [interaction checks](HIGH_LEVEL_SYSTEM_DESIGN.md#interaction-and-performance-criteria) for coverage and limits.

## Private login key

Draw once at signup. Android and web trace the pixels between samples on a 500 × 220 drawing pad. The app combines those pixels with the stroke order, coordinates, timing, movement, original username and fresh device randomness. The drawing stays on the device and is omitted from saved keys and backups. Redrawing a shape cannot recover a lost key.

Use a unique password of 16–128 characters with uppercase and lowercase letters, a digit and a symbol. Store it separately from the encrypted login key. A stolen login file allows offline password guesses. The [storage rules](SECURITY.md) describe the cost and limits of that protection.

1. Select **Create profile**, choose a handle and password, draw once, then select **Create & continue**. Save the encrypted key privately and reopen it to finish.
2. Select **Unlock** with your 1.0 login key and password. A new device starts with an empty history. No username, drawing or recovery code is needed at sign-in.
3. After a rename, use **Settings → Portable login key** to save a copy carrying your current name. Previous 1.0 copies still work. The name in a local history takes precedence.

**Version boundary.** CrypChat 1.0 accepts only its own account files and chat backups. There is no upgrade or import path from preview versions. Keep earlier installations, credentials and local data intact if you still need those conversations.

## Back up and restore chats

For stronger separation, select **Require a separate backup code**, then **Generate backup code**. The app verifies the password and key first. Store the generated 64 hexadecimal digits in a password manager separate from your files. The app needs that specific code again for this export. It cannot recover it. A later export does not strengthen older copies.

1. On the original device, open **Settings → Back up chats**. Confirm your password and key, select **Save encrypted backup** and keep the `.ccbackup` separate from the key. The file contains messages and their associated contact labels, reactions, replies and receipts. Account credentials, live sessions, drafts and device preferences stay out of the export.
2. Sign in on the destination device using the same account’s 1.0 login key and password. Open **Settings → Restore chats → Choose chat backup**. Select the encrypted file, confirm the current password and private login key, supply that export’s backup code if requested and choose **Import messages**. A synced folder or an installed Drive document provider can serve as the file location.
3. Missing messages are added once. Local copies of existing messages, the username, groups, pins and block settings stay unchanged. A backup can bring back deleted messages. Re-pair to send new messages. This is a manual transfer. There is no background sync or server copy.

## Other ways to chat

1. Start the preview below. Follow [profile creation](#private-login-key). Use the eye or **Show** to check the password. Change light or dark mode in **Settings**.
2. Select **Open second tab** and create another local profile with a different handle. Choose the other tab on each side. Use the contact profile in each tab to compare both fingerprints independently. Same-origin tabs can see invitations, presence, local labels and encrypted packets. Keep both tabs open.
3. Tap a direct message to open its glass menu. Right-click, long press and keyboard shortcuts also open it. Tap an emoji once to react or tap the selected emoji to remove it. A double tap on the message never sends a heart. Hold Reply, Edit or the final delete button until the progress fill completes. Copy and Forward use a tap. You can also edit or unsend your own live messages. Delete removes the local copy. Unsend requests removal on the peer after delivery. Forwarding to someone new requires a fresh pairing and a review before sending.
4. For a fallback without the relay, choose manual pairing. Swap invitations both ways through a separate channel and verify the fingerprints. Copy and transfer each encrypted packet **before** the next action, including reactions, edits and unsends. For a manual read receipt, select **Prepare seen receipt**, then transfer the resulting encrypted packet back to the sender. Only the latest outgoing packet is displayed. The system clipboard can keep copies.
5. Lock before handing over the device. Both apps default to manual locking after sign-in. Settings → Auto-lock can enable an idle deadline. Unfinished sign-in and key setup still time out. Use **Settings → Lock**, then **Unlock** with your password and login key. Select a thread in the desktop sidebar, or open **Chats** on a phone. A new conversation needs fresh invitations. Refreshing, closing or losing a session also ends the pairing.

Local history belongs to one Android installation or one browser profile and origin. Loopback and Wi-Fi URLs have separate storage. Use [encrypted chat transfer](#back-up-and-restore-chats) to move messages. No password reset, drawing recovery or cloud sync is available. Clearing site data, browser eviction or uninstalling the app can remove history.

## Build from source

The tested toolchain used Rust 1.101.0 with rustfmt and Clippy, protoc 37.1 on PATH, wasm-bindgen-cli 0.2.131, Node 26 and npm 11. Use macOS or Linux and install Git. The first build fetches pinned dependencies. Export any relevant values from [.env.example](.env.example) in your shell. No API credentials are needed.

```sh
rustup target add wasm32-unknown-unknown aarch64-linux-android
cargo install wasm-bindgen-cli --version 0.2.131 --locked
sh scripts/build.sh web
npm --prefix web run preview -- --host 127.0.0.1 --strictPort
```

Open the local URL printed by Vite. The preview serves a restrictive content security policy. Development mode permits inline styles for Vite. Keep the preview local. In a second terminal, run `sh scripts/build.sh check` with Chrome installed. This checks formatting, Clippy, Rust tests, native/WASM interoperability and browser behavior. Use a spare local port through `CRYPCHAT_TEST_URL` to run a separate preview.

### Share the preview over Wi-Fi

After building the web app, choose the computer’s private Wi-Fi IPv4 address. This macOS example assumes Wi-Fi uses en0. Other systems can set the address directly. The command needs OpenSSL with support for `req -addext`.

```sh
CRYPCHAT_LAN_IP="$(ipconfig getifaddr en0)" node web/lan.mjs
```

The host prints the public certificate file path and HTTPS address. For the beta, distribute the public PEM separately from an independently verified `target/beta/CrypChat-local-web.zip` built with `sh scripts/build.sh beta`. Follow [the tester guide](BETA.md) to run the local client. Use [encrypted chat backups](#back-up-and-restore-chats) to transfer history between browser origins. The direct LAN page remains available for compatibility testing. Anyone controlling that server can replace the code in that page.

Share the printed HTTPS address with devices on the same subnet. The default port is 8443. A firewall or guest network isolation can prevent access. The certificate is self-signed, lasts two days and changes on restart. Compare its SHA-256 fingerprint with the terminal on a trusted channel before using the preview. Stop if verification is unavailable or fails. Use a trusted certificate for deployment.

On both browsers, choose **Pair over Wi-Fi**, exchange Wi-Fi invitations in both directions and verify the full fingerprints. Keep both sessions open. The Rust relay starts with the preview. The host must stay awake. Restart after rebuilding. Ctrl+C stops the preview and discards undelivered packets.

| Tick | Meaning |
| --- | --- |
| Single | Encrypted locally. Delivery has not been confirmed. |
| Double · Delivered | The receiving app authenticated the message and saved encrypted history. |
| Green double · Seen | The message appeared in the focused, visible chat or the recipient explicitly returned a manual seen packet. |

The Wi-Fi relay deletes each encrypted packet when the recipient acknowledges local storage, before waiting for anyone to read it. In Settings, choose a direct delivery limit of five minutes (default), one hour, 24 hours, seven days, 15 days or 30 days. The registration inactivity setting offers Automatic, 24 hours, seven days, 15 days, 30 days or 90 days. Inactivity clears relay registrations and queued packets only. Local profiles, chats and exported files stay intact. Update both the relay and clients before selecting longer durations. In groups the owner selects an upper limit from one hour to 30 days. The [security guide](SECURITY.md) explains the limits. Same-browser tab delivery and manual transfers bypass the server.

To run the network tests on the preview host, set `CRYPCHAT_LAN_IP` and `CRYPCHAT_LAN_CERT` to the host address and the file containing its verified public PEM certificate. Run `node web/lan-test.mjs` with Chrome installed. The test pins this certificate, creates two temporary browser profiles, checks inbox ownership, verifies receipt transitions and simulates a local storage failure.

### Android

Use JDK 21, Gradle 8.13, Android SDK 36 and NDK r27d. Export `ANDROID_HOME` and `ANDROID_NDK_HOME`. Set `GRADLE_BIN` if Gradle is outside PATH. Run `sh scripts/build.sh android` to generate an ARM64 debug build at `android/build/outputs/apk/debug/CrypChat-debug.apk` and a separate test APK. Android requires API 26 or later. Other ABIs are outside this build.

For the interoperability check, build the web and Android targets and set `ANDROID_SERIAL` to a disposable running ARM64 emulator. The test starts a new app process and consumes temporary test files inside the app cache. Run only on a fresh emulator with no personal data.

```sh
adb -s "${ANDROID_SERIAL:?Choose a disposable emulator}" install -r android/build/outputs/apk/debug/CrypChat-debug.apk
adb -s "$ANDROID_SERIAL" install -r android/build/outputs/apk/androidTest/debug/CrypChat-debug-androidTest.apk
node web/android-interop.mjs
```

With the host variables and verified certificate from the network test, run `node web/android-wifi.mjs` on the host. It launches the real activity on the emulator and an isolated Chrome profile. ADB exchanges test markers and initial invitations only. The test checks both fingerprints, relay removal before viewing, two-way delivery, seen status and typing in both directions, then checks portable login, Settings import and repeat imports on Android.

## Scope and release

The prototype uses libsignal’s ML-KEM-1024 option with Curve25519 and its session cipher and ratchet. File and password unlock is local to the device. Private Wi-Fi groups use a separate shared secret and support configurable relay expiry. An internet service, global discovery and automatic cloud backups remain outside the beta. No project license has been selected. The upstream Signal library uses AGPL-3.0-only. Resolve distribution terms before publication.

In the author’s working tree, run `python3 scripts/snapshot.py` and then `python3 scripts/snapshot.py --check` to update the local public mirror. A standalone checkout needs no mirror for builds or tests.

Before a public release, select a license, check dependency licenses, publish a private security reporting channel and verify the release against its file guide. Keep real conversations, drawings, keys and backups out of examples and issue reports.
