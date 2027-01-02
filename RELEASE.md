# CrypChat release checklist

The first milestone is a private Wi-Fi trial with synthetic conversations. It uses the host computer and the existing in-memory relay. The separate hosted beta requires relay passes. There is no Google Play listing or automatic cloud sync.

## Candidate verification

Use an isolated updated host to test approval and revocation. Keep the previous relay alive if it still holds queued items. Run the Android and web integration test with CRYPCHAT_TEST_MANAGED=1 to require live direct revocation and explicit group approval. Before expansion, complete the [device tests and independent review](DEVICE_REVOCATION.md#gates-before-activation).

| Check | Result |
| --- | --- |
| Shared core, relay and Chrome | 20 Rust tests, 15 browser tests and five local client tests passed. The browser suite includes three members and delayed group delivery. |
| Private beta APK | The current build launched on a 4 KB Android 15 ARM64 emulator. The previous build also opened Settings and the offline privacy notice. The earlier build also ran on a 16 KB emulator. Repeat on a 16 KB device before wider use. |
| Android and web | Instrumented Android and Chrome exchanged messages through the verified local client on the 4 KB emulator. Group messaging and a single-tap reaction, direct delivery removal, seen receipts, typing, credential checks, profile deletion, portable login and restore passed. |
| Packaging | Verified APK signing for the beta, native alignment, archive checksums and matching native cores across builds. The separate Play bundle is unsigned. |
| Remaining validation | Physical devices and independent review remain open. Beta lint reported zero errors, one hint and eleven warnings about supported targets, dependency updates and Kotlin helpers. |

## Host a private session

1. Use a trusted, isolated private network where only the intended testers can connect. The preview accepts the entire selected IPv4 subnet. Do not forward a port or expose the server to the internet.
2. Follow [the build prerequisites](README.md#build-from-source). Include Android SDK Build Tools 36.0.0, Python 3, OpenSSL and Chrome. Run the commands below from a development checkout. A full Android build needs the local debug signing identity for private test builds.
3. Check the host terminal for the address and certificate fingerprint. Give testers the public PEM file and confirm the certificate fingerprint through a separate trusted channel. Have the builder provide the APK and local web archive digests independently of the Wi-Fi host. Confirm the tester can reach the host and independently compare the certificate. If the browser cannot establish a secure context, stop. Do not disable security checks.
4. Keep the host awake. Closing it clears queued traffic. Stopping and restarting it changes the certificate. A different site origin has a different browser store. Save a portable login key and encrypted backup before switching origins.
5. Use [the tester guide](BETA.md). Before inviting others, test on a physical ARM64 phone and a separate computer. Verify that both sides can pair, exchange messages, recover after locking, import a backup and delete only the intended local profile. Check the save picker and lock timer on the actual browsers and phones you intend to support.

### Build and verify

```sh
sh scripts/build.sh beta
sh scripts/build.sh check
python3 scripts/license_inventory.py
```

The beta build checks the web output, APK signature, manifest protections, native code and APK alignment, and the shared [privacy notice](web/public/privacy.txt). The local kit at `target/beta/CrypChat-private-beta.zip` contains the APK, instructions, notice and checksum. The desktop kit at `target/beta/CrypChat-local-web.zip` contains the launcher, web assets, hash manifest and instructions. The builder supplies `target/beta/SHA256SUMS` separately. Use a trusted computer separate from the relay to build and verify the client. Keep tool caches, private keys, app data and logs off the server. The host is a separate process. Start it with [the Wi-Fi instructions](README.md#share-the-preview-over-wi-fi).

The 1.0 test package is `chat.cryp.app.beta.v1` and the launcher label is CrypChat 1.0. It is non-debuggable and signed with the local Android debug identity. Keep that identity private and stable across test updates. The release ID remains `chat.cryp.app`. Earlier beta data stays in its own installation. Uninstalling can remove the only copy of chat history.

### Independent review and device checks

Record the source, APK and desktop archive hashes, device models, OS versions and results using synthetic accounts. Check certificate rejection, lost connectivity, app switching, auto-lock, private recent apps and the file picker. Verify that password and login file suffice on a fresh device. Check that older files fail without changing local data. Test normal and code-protected chat exports between installations. Verify failed credential checks never reveal a backup code. Check deletion on delivery and Seen on opening the chat.

An independent reviewer should compare the built clients to the reviewed source, examine credential handling and version compatibility, verify the separation of the relay and web distribution, review the pairing and receipt logic and document findings for retest. No independent sign-off or physical device result is recorded yet.

### Before handing out binaries

- Choose the project license and review redistribution, source and attribution obligations. Five Signal-related entries in [the inventory](DEPENDENCIES.csv) declare AGPL-3.0-only. Review [libsignal](https://github.com/signalapp/libsignal) and [the license text](https://www.gnu.org/licenses/agpl-3.0.html) before sharing builds. Keep corresponding source and required notices with the release. No license has been assigned on the owner's behalf.
- The inventory reports declared licenses across target-specific Cargo metadata, non-development npm packages and the resolved Android release runtime. It includes indirect packages and may include build-time dependencies. It is not a legal determination. Compare regenerated output in `target/dependency-licenses.csv` with the reviewed file. Missing Maven metadata is flagged. A maintainer can supply verified public POMs at `target/license-poms/<group>/<artifact>/<version>.pom`, including a direct parent POM when a license is inherited.
- Confirm who is responsible for the test, how to contact them privately, what test data is permitted and when to remove it. The included notice describes the local test only. Do not ask for passwords, keys, invitations, backups or message screenshots in feedback.
- Review the [security report](SECURITY_REVIEW.md), including the limitations of peer verification and older login files. A test run is not an independent security assessment.

## Public release gates

These are separate from the private trial.

| Area | Work remaining |
| --- | --- |
| Ownership | Confirm publisher identity, support and private security contact, source license, notices, permanent application ID and version policy. |
| Internet service | The [free test configuration](HOSTING.md) supports device passes, rate limits and a private Durable Object. Validate those controls on a real host. Review access lifecycle, capacity, provider trust, incident response, retention and deletion before inviting anyone. |
| Safety | Independently review the shared core, web distribution and transport. Test physical devices, browser engines, low memory, sleep, updates, backup restoration, lost credentials and network failures. Resolve findings and test rollback. |
| Web | For a hosted version, verify the domain, HTTPS, headers, privacy and deletion pages and production build provenance. Keep user content out of analytics and server logs. Never publish the checkout or a development server. |
| Google Play | Run `sh scripts/build.sh release` for an unsigned release APK and AAB in addition to the beta kit. Configure an owner-controlled upload key and Play App Signing separately. Check version code, supported devices, official target API, native compatibility, listing assets, app access, age and content declarations, privacy policy and Data safety. Check whether the account-deletion policy applies to the final profile model. Local removal does not delete a server account. Complete any required testing track. |

### Official Android references

Check the [target API policy](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en), [16 KB page guidance](https://developer.android.com/guide/practices/page-sizes) and [signing process](https://developer.android.com/studio/publish/app-signing) at submission time. Review [User Data](https://support.google.com/googleplay/android-developer/answer/10144311?hl=en), [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en) and [account deletion](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en). For personal accounts created after November 13, 2023, Google describes [a closed test with at least 12 testers continuously opted in for 14 days](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en) before applying for production access. A private APK trial does not count as that Play track.
