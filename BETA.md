# CrypChat 1.0 private Wi-Fi beta

Use fictional names and test messages. This build is for invited testers on one trusted private network. Anyone on that subnet may reach the preview. The host has no tester allowlist. Use a separate Wi-Fi network restricted to your group. Keep this kit and invitations within the group.

## Private groups

Use **Chats → Groups → Create group**. Android needs the host from an active pairing or a web Wi-Fi invitation. Choose how long the host may keep undelivered copies and inactive memberships. Confirm your password and login key. Open **Group details → Copy private invitation** and send it privately. Members select **Join group**, check the host and paste the invitation. On updated hosts the owner must also approve each device. Compare the full device code privately, then select **Group devices → Approve**. To decline or revoke, select the matching device and confirm removal. This clears its queued copies. Create a fresh group with a new invitation to replace the shared secret. On older hosts any invitation holder can join. Use different usernames. The group holds up to 16 members.

Keep this host running. Open the group to send and collect messages. A member who joined before going offline can reopen the group to collect unexpired messages. Tap a message, then tap an emoji once to react. Choose the same emoji again to remove it. Local history stays encrypted after the host closes. Create a new group after a host restart. Restoring history in Settings requires your password and key and excludes live group credentials.

## Chat controls

Tap a quoted reply in a direct chat to jump to the saved original. Open **Group details → Pin group** to keep a group at the top on this device. A **Review** button lets you inspect a supported HTTPS address before opening it. Cancel to stay in the chat. CrypChat does not fetch link previews.

You can edit a direct message for 15 minutes or unsend it for 24 hours. Each updated device counts from the time it saved the original. A late request can leave the other person's copy unchanged. Older clients may follow different rules. Unsend cannot erase screenshots, exports or backups.

## Before you start

1. Get the APK or CrypChat-local-web.zip from the beta builder. Compare its SHA-256 with the value received independently of the Wi-Fi server. On macOS use `shasum -a 256 CrypChat-local-web.zip` before extracting. Stop on any mismatch. Ask the host for the HTTPS address, the public relay PEM file and its certificate fingerprint through a trusted channel. Never install this certificate as a root.
2. On desktop, use Node 26 and Chrome. In the extracted folder run `node local-client.mjs "$RELAY_URL" "$PUBLIC_PEM"` with the host HTTPS address including port and no trailing slash, followed by the path to the public certificate. Compare the printed certificate fingerprint with the host before opening `http://127.0.0.1:47831`. Keep the terminal open. Stop if startup fails. The direct Wi-Fi website lets its host control the login page. Use the verified local client for testing. After a relay restart, close the tab, restart the client with the new certificate and pair again.
3. On an ARM64 Android phone running Android 8 or later, verify the supplied APK checksum against the host's copy. Install CrypChat-beta.apk only from the trusted host. If you temporarily allow installs from that source, turn the permission back off. Open **CrypChat 1.0**. It uses separate storage from the earlier beta. Do not uninstall the original to install the beta.
4. Read **Settings → Privacy and data** or the enclosed privacy.txt. Create a different test profile on each device. Use a unique password of at least 16 characters, draw once, save the encrypted login key and reopen it. Keep your password separate from the file. Anyone who obtains the file can try passwords offline.

Only 1.0 login keys, encrypted histories and chat backups work here. Earlier test accounts stay in their original installation. There is no conversion or password reset. On a fresh device, use the 1.0 key and password, then import an encrypted chat backup from Settings.

## Pair by QR or NFC

Open **Pair over Wi-Fi → Show QR** and choose **Scan QR** on the other device. Keep scanning until all frames are collected. Review the host and contact, then scan the other device’s reply. Two phones can use **Use host only for two phones** on the first phone after scanning the website. Show its new invitation to the second phone and scan the reply back. Supported Android phones can use **Share by NFC** and **Read NFC** for each transfer. Keep both phones unlocked and together. The share screen closes after 90 seconds. Check the host and contact before starting a chat. Groups also accept QR and Android NFC invitations.

On an updated host, **End chat → Revoke this pairing** ends both direct connections and discards their pending messages. It does not revoke a login file or erase stored history.

## Local privacy controls

On Android, tap your initial in the upper left to open Settings. Before sign-in, tap the profile icon there. Use **Settings → Relay timers** on Android or the main Settings list on the web to set direct message expiry and registration inactivity. Signed-in auto-lock starts off. You can enable it and optionally lock after ten seconds away. Keep that second option off when you need longer to use a file picker. In **Settings → Back up chats**, select **Require a separate backup code** for additional protection. Store the generated code separately from the backup and login credentials. Each protected export needs its own code. Losing it makes that file unrecoverable. Use **Settings → Restore chats** on the same account to import it.

## Pair and try a conversation

1. On the website, choose **Pair over Wi-Fi → Copy Wi-Fi invitation**. Transfer only that invitation privately to the phone. Never send a login file, password or backup to your partner.
2. On Android, paste the invitation. Check the displayed host and certificate fingerprint. Copy the Wi-Fi reply and paste it into **Their Wi-Fi invitation** on the website. Choose **Check Wi-Fi invitation** and then **Start chat** on Android.
3. Open the contact profile on each device and compare both fingerprints with your partner. Check that typing appears and clears. Send a message in each direction. Check delivery with the thread closed and Seen after opening it. Tap the message, then tap an emoji once. Open the menu again and tap the same emoji to remove it. Also try a long press or right click, hold Reply or Edit, and clear a test message.
4. Lock and reopen your profile. Verify saved test history. Pair again for a new live session. A lock, refresh or host restart ends the pairing. Verify that the unlocked app stays open in manual mode. Enable a short timer and verify that it locks on expiry.
5. Try **Settings → Back up chats** with the password and login key. For extra protection, select **Require a separate backup code → Generate backup code**. Save this code apart from the file and confirm. Sign in on a new device using the same file and password. Under **Settings → Restore chats**, select the backup, recheck your credentials and enter the code only if that backup requires it. A lost code makes that export unreadable. Chat history does not sync automatically.

## After testing

Use **Settings → Delete local profile** to erase a test profile from that device. Repeat on every device and remove test key files, backups and clipboard contents separately. Copies held by others and exported files remain usable. The relay discards acknowledged packets and expires pending direct packets after five minutes. Group deliveries expire at the chosen interval or earlier if membership ends.

Send feedback privately to the person who invited you. Include the app version, browser or Android version, steps, expected behavior and what happened. Leave out invitations, screenshots of private content, passwords, keys, messages and backups. Stop testing and notify the host privately if data appears under another profile.
