# Cinny 5 Web Push (WIP)

**Merged into `dev`, but not yet cleared for release.** Basic delivery works with the existing gateway. Live recipient passthrough, system notification behavior, and in-place upgrades still need verification. See the P2 checklist in [`TASKS.md`](../TASKS.md).

The fork's [`config.json`](../config.json) uses the existing gateway at `sygnal.krishu.moe`, app ID `moe.krishu.cinny.web`, and VAPID public key by default. Reuse the gateway for integration testing, but use test accounts and an isolated domain or browser profile to avoid modifying subscriptions still in use by the previous version. Configuring a gateway does not opt in new users. Each user must enable background notifications and grant browser permission on first use.

For self-hosting, see the [Sygnal setup guide](sygnal-setup.md). The app key under Sygnal's `apps:` must match `webPushAppID`, and the gateway's VAPID private key must match the configured public key. Never put the private key in `config.json`. Removing the configuration hides the Web Push settings but does not remove registered pushers from homeservers.

## Smoke Test

1. With Node 24.13.1, run `npm ci`, `npm run build`, and `node --test tests/*.test.mjs`. Serve the build over HTTPS. For local development, use a localhost origin the browser treats as secure.
2. Sign in to account A and enable **Background Notifications** under **Settings → Notifications**. The switch shows as enabled only after the browser grants permission and the homeserver registers the pusher.
3. Send an ordinary message, a sticker, an encrypted message, and an invitation from another account. Verify delivery with the app closed. When the gateway supplies content, ordinary messages and stickers show the sender, room, and plain-text body. Invitations show the inviter and room. Encrypted messages never show the body. Missing content or event types fall back to a generic alert. Precise click routing is enabled by default for valid Web Push configurations, but missing routing data such as the recipient can still take the user to the account picker.
4. Sign in to account B in the same browser. Test once with both accounts on the same homeserver and again with accounts on different homeservers. Enable background notifications for A and B and check that both receive pushes. Disable only A and verify that B still receives pushes. A's homeserver pusher is removed, but the browser subscription is not canceled.
5. Enable both **Desktop Notifications** and **Background Notifications**. With A's page visible, send a message in a different room and test both arrival orders: page first and service worker first. Check for duplicate alerts. Hide or close A's page and verify background delivery. Disable background notifications for A only and confirm that this does not affect B.

## Notification Click Routing

**Implemented and enabled by default; live gateway verification is pending.** A valid Web Push configuration enables precise routing even if `clickRouting` is omitted. The existing gateway, app ID, and VAPID public key do not need to change. Set `pushNotificationDetails.clickRouting: false` for testing or rollback to the standard account picker. This does not stop push delivery or remove `recipient` metadata already stored on a pusher.

The routing key is **`(recipient, room_id, event_id)`**. The `recipient` is the full Matrix user ID (MXID), such as `@alice:example.org`, taken from the pusher receiving the notification. The room and event come from the Matrix event that triggered it. Route only as far as the available fields allow. Never fill gaps from the sender, the active tab, or the last room opened.

### Wire Format v1: Recipient on the Pusher, Room and Event on Each Push

1. **Client → homeserver, on registration:** The authenticated session calls `POST /_matrix/client/v3/pushers/set` with `append: true`, `pushkey` set to `p256dh`, and the existing `data.url`, `endpoint`, `auth`, and `events_only: true` values. It adds the following `default_payload` under `data`, using the authenticated session's `userId` as `recipient`. The gateway sees the recipient MXID, but no additional device ID or access credentials. Do not log the MXID in diagnostics.

   ```json
   {
     "default_payload": {
       "moe.krishu.cinny.route": { "v": 1, "recipient": "@alice:example.org" }
     }
   }
   ```

2. **Homeserver → Sygnal, on each notification:** The [Matrix Push Gateway API](https://spec.matrix.org/latest/push-gateway-api/#post_matrixpushv1notify) carries event data under `notification` and each pusher's data in `notification.devices[].data`. Neither `sender` nor the boolean `user_is_target` identifies the recipient account. Multiple accounts can share a browser subscription, so `endpoint`, `pushkey`, and `app_id` cannot distinguish them either.
3. **Sygnal → service worker, after browser decryption:** [Sygnal's `_build_payload`](https://github.com/element-hq/sygnal/blob/main/sygnal/webpushpushkin.py) merges the target device's `default_payload` into the top level, then fills fields such as `room_id`, `event_id`, and `type` from the notification. It does not forward the entire `/notify` request. The custom field is namespaced to avoid conflicts with standard fields. This is an **expected payload, not a capture from the live gateway**:

   ```json
   {
     "moe.krishu.cinny.route": { "v": 1, "recipient": "@alice:example.org" },
     "room_id": "!garden:example.org",
     "event_id": "$ev42",
     "type": "m.room.message",
     "sender_display_name": "Ada",
     "room_name": "Garden",
     "content": { "msgtype": "m.text", "body": "See you tomorrow" }
   }
   ```

   Treat valid Matrix room and event IDs as opaque strings. Do not use their domain portions to select an account. Fields such as `type`, `membership`, `content`, display names, and counts are optional and are not part of the routing key. The example targets `(@alice:example.org, !garden:example.org, $ev42)`. If Bob receives the same event in the same browser, only the first value changes, to `@bob:example.org`. The two deliveries retain their separate recipients and may be grouped for display.

### Account Matching and Existing Subscriptions

- `recipient` identifies an account, not a specific login, and grants no access. Cinny does not generate a UUID or maintain an extra account mapping. On click, the page matches the full MXID, including its server name, against signed-in sessions' `userId` values. It enters an account automatically only if the match is unique. If the account has signed out or the match is ambiguous, it returns to the picker. Signing in again can restore routing to that account, but only to events the new session has permission to read.
- **An in-place upgrade does not require enabling push again.** If an enabled pusher matches the current browser subscription but lacks `recipient`, the original account updates `data` using the same `app_id` and `pushkey`. It keeps `append: true` and the remaining settings without unsubscribing or prompting for permission. If the old client temporarily removed the pusher in the foreground, the stricter [upgrade conditions](#in-place-upgrade-from-412x) apply. If the update fails or a push lacks `recipient`, its preview can still appear, but clicks fall back to the account picker.

### Grouping Background Notifications

Group only Web Push notifications with known recipients, the same room and event IDs, and exactly the same displayed title and body. Show the first notification immediately. Later deliveries reuse the same `tag` to update a notification that is still visible without requesting another sound. The body adds only a recipient count, such as “2 accounts received this notification,” not account names that would appear on the lock screen. Keep notifications separate if previews differ, IDs are missing, or Web Locks cannot serialize the update. After the user dismisses the notification, no deduplication record is retained; a later delivery can show again.

Store recipients directly in `Notification.data`. This does not require an account mapping or a change to Sygnal's wire format. New notifications use local format v2; clicks still accept v1 notifications with a single `recipient`:

```json
{
  "type": "cinny-web-push",
  "v": 2,
  "recipients": ["@alice:example.org", "@bob:example.org"],
  "roomId": "!garden:example.org",
  "eventId": "$ev42"
}
```

### Click Behavior and Fallbacks

The service worker accepts only supported versions, valid recipient MXIDs, and the expected Matrix routing fields. It treats invalid IDs as missing and never follows a payload-provided URL. Preview and routing are separate: ordinary messages and stickers can show plain text, invitations have their own preview, and encrypted events remain generic even if `content.body` is present. `Notification.data` contains only the allowed routing fields, omitting missing values. It does not carry the original payload, message body, ciphertext, display names, or credentials.

| Confirmed target at click time                                             | Behavior                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing or invalid MXID, unknown version, or no matching signed-in session | Open the account picker. Do not try the room or event under other accounts.                                                                                                                                                                                                                                                              |
| Multiple recipients still signed in                                        | Show only those recipients. Let the user choose which account opens the message rather than preferring the active account.                                                                                                                                                                                                               |
| Known account, but only a count or no valid room ID                        | Open that account's notification inbox. Do not invent IDs. Sygnal normally filters out pushes without an `event_id` when `events_only: true`, so do not rely on these pushes for badges.                                                                                                                                                 |
| Known account and a current invitation to that account                     | Open its invitation inbox. Use the account's local invitation state to confirm the match by `room_id`; an arbitrary `membership: invite` event in the room is not enough.                                                                                                                                                                |
| Known account and room, but no valid event ID                              | Open the room if the account can access it. Otherwise, open its notification inbox.                                                                                                                                                                                                                                                      |
| Full routing key, including stickers and encrypted events                  | Load event context in the target session and navigate with `useRoomNavigate().navigateRoom(roomId, eventId, { replace: true })`. If sync or decryption identifies a thread reply, open the thread and jump to that reply's own `event_id`. If the event is inaccessible, fall back to the room if accessible and otherwise to the inbox. |

For a single recipient on a warm start, the service worker checks open windows with `postMessage`. It sends the room and event IDs only to a window whose active session matches. On a cold start or with multiple recipients, it stores the target in IndexedDB for up to five minutes and opens the entry page within the service worker's scope with a one-time `cinny-push` handle. The page consumes the record and removes the handle from the URL. The URL never carries MXIDs, room IDs, or event IDs. The handle is only for the click handoff, not an account identifier.

After initial sync, the selected session checks whether it has an invitation or has joined the room, then navigates to the event. Failed or timed-out lookups use the fallbacks above. The upstream router and `pathUtils` build the final route. Hash routing and subdirectory deployments still need real-device verification. Background grouping only changes how background pushes are displayed; coordination with desktop notifications is covered below.

### Completed Local Verification

- At the click-routing milestone, the production build and 20 Web Push tests passed. Built service-worker tests covered concurrent delivery, distinct previews and events, redelivery after dismissal, and clicks that do not assume a recipient account.
- An isolated Chromium profile with mock sessions verified the cold-start picker, navigation to the selected recipient, and automatic navigation when only one recipient remained. These tests did not use the OS notification UI or the live Sygnal gateway to verify grouping and event navigation.

### Required Before Release

- Use the default configuration on an isolated deployment with the existing Sygnal gateway, two test accounts, and one browser subscription. Check each account's `/pushers` response for its own full MXID. Trigger a notification for both accounts with the same room and event. **The service worker must actually receive both pushes**, each with the correct recipient and the same `room_id` and `event_id`. Registration responses and `/notify` logs are not sufficient. Test with both the same and different homeservers. Record only redacted results, not full payloads, subscription URLs, or keys. If the gateway drops `recipient`, the click should open the account picker. If passthrough is incorrect or crosses accounts, disable precise routing with `clickRouting: false` while investigating.
- Verify that matching previews for A and B produce one alert and that the second delivery is silent. Verify separate alerts for different previews, and that a later push can display after dismissal. Grouped clicks must list only signed-in recipients. A notification addressed only to A must never open B after A signs out. Test old pushes without `recipient`, unknown versions, invalid JSON, missing room or event IDs, count-only pushes, invitations, encrypted messages, and thread replies. Cover foreground and closed states, multiple tabs, initial sync, installed PWAs, hash and subdirectory deployments, and in-place upgrade without a new permission prompt. These checks are separate from the basic delivery smoke test already completed.

## Legacy 4.12.x Notification Links

- Same-deployment `/to/<roomId>/<eventId>` links still work, with the event ID optional. New notifications do not generate these links. Hash deployments also accept the path-based `/to/…` URL opened by the old worker and convert it to the configured hash basename. The host must serve the SPA entry page for those legacy paths.
- After the new service worker takes over, clicks on 4.12.x ordinary-message, sticker, or encrypted-message notifications left in the notification center use only validated room and event IDs. The worker passes them to the page with a one-time IndexedDB handle scoped to the deployment. It does not trust the sender, an extra recipient field, or a URL from the old notification. Legacy invitation and count-only data are not supported. If storage is unavailable, open the standard account picker.
- If exactly one account is signed in, open it directly to preserve the 4.12.x experience. With more than one account, ask the user to choose rather than guessing from the last active account. Apply the new navigation and permission checks: fall back from an inaccessible event to an accessible room, then to the notification inbox if the room is inaccessible. If no account is signed in, show sign-in. This compatibility path is independent of `clickRouting`.
- Automated tests and an isolated Chromium simulation covered legacy links, account selection, and notification handoff. For a real upgrade test, leave a 4.12.x notification in the OS notification center, confirm that the new service worker has activated, and then click it.

## Desktop Notifications and Background Web Push

- **Neither path waits for the other.** Push registrations remain stable regardless of page visibility. The page matches current-account incremental sync events against `/notifications`. If the service worker shows the notification first, the page does not show another popup or play a sound. If the page shows it first through the same service-worker registration, the worker silently updates the original tag. A local event lock scoped to that registration prevents concurrent duplicate creation. Background grouping across accounts still works as described above.
- **Every push creates or updates a visible notification.** As in `906afeeb`, `events_only: true` avoids pushes intended only to update counts. As in `2d88dd04`, the worker calls `showNotification` even if a received push cannot be parsed or matched. Page visibility, a badge update, or a duplicate event is not a reason to skip it. Encrypted messages never show the body.
- **Do not guess when identifiers are missing.** With working background push, the service worker handles invitations and counts that the page cannot match to events. When `clickRouting` is off or Web Locks are unavailable, the page does not display an extra alert it cannot coordinate with push. Full deduplication is not guaranteed if the gateway drops `recipient` or locks or OS notification APIs are unavailable. A focused page already showing the room does not alert on its own, but the service worker may still display a received push.
- **A late push can reappear after dismissal.** If the page notification is still visible, a same-tag silent update keeps a single record in the notification center. Whether the OS shows a second banner still needs real-device testing. If the user dismisses the notification before the push arrives, the worker displays a new one. This is intentional: do not delay delivery or skip a received push to prevent it.
- **When background push is disabled or unavailable,** the page can still notify. If only an unread count is available, a generic alert from an unfocused window opens the notification inbox.
- Automated tests cover both arrival orders, concurrency, account isolation, and silent updates for duplicates. Use two accounts with real browsers and the live gateway to verify system sounds and whether the browser generates a `userVisibleOnly` fallback alert.

## App Badges and Read Cleanup

- Where the Badging API is supported, the app icon shows total unread room and thread notifications for the **most recently used account** only. Zero clears the badge; another account's older tab must not overwrite it. Browsers without badging still display and clear notifications. When the app is fully closed, Web Push counts do not update the badge.
- After a sync, if raw room and thread unread notification counts go from nonzero to zero, Cinny clears that account's message notifications shown before the sync response arrived. This uses raw counts, not UI counts filtered by mute settings. It leaves invitations, pushes missing recipients or event IDs, and old notifications without cleanup metadata alone. Cleanup metadata records only the notification category and local display time, not the body.
- If a grouped notification still has other recipients, keep its tag and silently update its recipient count and click target. If it cannot be updated safely, such as while another push is modifying it, leave it in place. If the app is closed, cleanup waits for a later account sync that confirms the counts reached zero. The push gateway does not trigger cleanup directly.
- On a real device, send A and B one grouped notification. Read A's room and thread notifications on another device, then confirm that only B remains after sync. Read B's notifications and confirm that the alert clears. Also test switching the most recently used account, muted rooms, closing an installed PWA with badging support, old pushes without a recipient, and in-flight messages. Automated tests cover selection, cutoff times, and update logic, not the actual OS notification UI.

## Manual Gateway Test Results

Subscription, background delivery, ordinary message text, and sticker descriptions were verified with the existing Sygnal gateway.

Stickers initially failed to notify because the receiving homeserver's push rules did not match unencrypted `m.sticker` events. Updating the rules fixed delivery without a client change. If ordinary messages arrive but stickers do not, check the receiver's push rules and room notification settings first. Then use the event ID to verify that Sygnal received the `/notify` request. Seeing the original event in the timeline does not prove that the homeserver forwarded a push. Cinny shows sticker descriptions, not sticker images.

## Subscriptions, Repair, and Disabling Push

- **Disable Background Notifications:** Remove only the current account's Web Push registration for this browser. Previously recorded push keys can be removed even if the browser subscription has expired. Do not cancel the shared browser subscription.
- **Repair:** If the browser subscription is missing, create one and register it for the current account. Reuse a working shared subscription. Use Recreate if an expired subscription or one made with a different VAPID key still exists. If the homeserver removed the pusher, Cinny does not silently recreate it; the user can confirm Repair in settings.
- **Recreate:** Replace the browser subscription only after confirmation. Do not cancel a subscription that may be shared with other local accounts; try Repair first. Register the new pusher before removing old push keys. Keep failed removals for retry.
- **Reset All:** After confirmation, remove every pusher registered for the current account on its homeserver, including email and other devices. Do not affect other Matrix accounts or cancel the browser subscription. Report the number of failures after a partial reset. A retry reads the registrations that still exist.
- **Sign out:** Before revoking the session, try to remove the Web Push pusher for the current account and browser, leaving email and other devices alone. Cleanup failure does not block sign-out. Remove only that account's local push records.

Still to test on a real homeserver: disabling A must not affect B on a shared subscription; Repair must recover a lost subscription; Recreate must not cancel the shared subscription while B is signed in; and B must still receive pushes after A signs out. Use test accounts only to verify Reset All for email and other devices and to simulate partial failure.

## In-Place Upgrade from 4.12.x

- Merge global `settings` into per-account settings only when the old single-account session can be identified. Map `useInAppNotifications` to **Desktop Notifications** (`showNotifications`) and `roomAvatars` to `roomListShowAvatar`. Prefer existing new values, including `false`. Preserve other same-named preferences, such as notification sounds, and fill missing settings with upstream defaults. Remove the old global record only after saving successfully. If the old account cannot be identified, do not assign its settings to the first account opened. Convert legacy field names already stored by early 5.x versions in per-account records as well.
- Do not store `usePushNotifications` as a new setting. Before migrating ordinary preferences, record the original device's legacy opt-in, subscription endpoint, and `p256dh`. Do not infer Web Push opt-in from the desktop notification switch.
- When upgrading on the same browser and site, reuse the account's existing homeserver pusher if it still matches the browser subscription. No re-enabling is needed.
- If the old client temporarily removed the pusher while in the foreground, the new client can restore it when the original account opens. This requires an explicit old opt-in, granted browser notification permission, and matching subscription endpoint, `p256dh`, and VAPID public key. It does not prompt for permission or create a new browser subscription.
- Automated tests and simulated storage in an isolated Chromium profile verified that settings migrate only to the legacy account, preserve existing new values, and are not duplicated on reload. Real 4.12.x in-place upgrades still need testing with both an existing pusher and a pusher temporarily removed in the foreground. Also verify that no registration occurs if the legacy account never enabled push, browser permission was revoked, the VAPID key changed, or a different account opens. After migration succeeds, close and reload the app to check that it does not register again.

An existing subscription made with a different VAPID public key is not silently replaced. Use an isolated browser profile when testing same-origin upgrades to avoid affecting active subscriptions.
