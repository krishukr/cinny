# Cinny Fork Migration to Upstream v5.0.1

This migration was merged into local `dev` in `e8db4742`. The [root `TASKS.md`](../../TASKS.md) tracks the remaining P2 acceptance tests.

The goal was to adopt the upstream SDK, multi-account sessions, routing, and timelines while preserving the fork behavior described in [`AGENTS.md`](../../AGENTS.md), especially Sygnal Web Push.

**Integration status:** Local `dev` includes `upstream/dev` through `6c5deee2`. **Web Push is still a work in progress; merging does not mean it has passed acceptance testing or is ready to release.** The fork retains its Sygnal gateway, app ID, and VAPID public key. No new gateway is needed.

## Main Commits from `port/web-push-v5`

- `01418ad2`: Added gateway configuration, background previews, and click fallback to the account picker.
- `b955316d`: Added per-account registration and disabling, legacy subscription reuse, Repair, Recreate, sign-out cleanup, and Reset All.
- `2ed424f1`: Restored notification settings, separate Danger Zone cards, and legacy confirmation dialog layouts.
- `29d37960`: Documented gateway integration and operations in [`docs/web-push.md`](../web-push.md).
- `1160a418`: Added routing to the recipient account, grouped background notifications for matching events and previews, and the grouped notification account picker.
- `3304bb54`: Standardized the English labels and error messages for notification settings and the Danger Zone.
- `bec00545`: Documented click routing, notification grouping, and live acceptance tests.
- `717290b2`: Restored **Last seen**, presence lookups when local data is missing, and focus-based presence reporting.
- `344596b0`: Enabled precise click routing by default while keeping an explicit opt-out.
- `f42623b9`: Migrated legacy desktop notification and room-avatar settings to the original account without overwriting current preferences.
- `642e4a61`: Added independent, bidirectional deduplication, desktop message previews, app badges, and per-account read cleanup.
- `b5c793f0`: Restored legacy `/to/…` links and old message notification clicks. Skip account selection only when exactly one account is signed in.
- `c0901dcf`: Added direct parent spaces to Add Existing.
- `0b5a8b00`: Restored portrait and landscape support for installed PWAs and the service-worker update prompt.
- `a7407410`: Ported the Sygnal setup guide and Compose examples without changing the live gateway.
- `f4204fc2`: Preserved the fork's upstream sync configuration and workflow policy.
- `035553c2`: Merged the latest `upstream/dev` without restoring CI or deployment workflows removed by the fork.
- `d059dc88`: Preserved the suppression of page notification sounds on phones and kept local `.env` files ignored.

After integration, `npm ci`, the production build, and 47 automated tests passed. Basic delivery had already been verified with the existing gateway. Live recipient passthrough, real system notifications, in-place upgrades, and multi-account subscription lifecycle regressions remain in P2. The 17 pre-existing upstream TypeScript diagnostics must be resolved before release.

## Baselines

- Fork `dev` / `origin/dev` at the start: `912095b7` (4.12.8). Port baseline: [`9383ed07` / v5.0.1](https://github.com/cinnyapp/cinny/releases/tag/v5.0.1). Common ancestor: `1e6412ed`. Before integration, a fresh fetch brought `upstream/dev` through `6c5deee2`, three workflow-related commits beyond the port baseline.
- A trial merge with `git merge-tree --write-tree HEAD upstream/dev` reported **23 conflicting files**: 17 content conflicts and 6 modify/delete conflicts. Files such as `src/sw.ts`, config types, and settings merged automatically but still needed review for account isolation, permissions, and runtime compatibility.
- In an isolated directory, unmodified upstream passed `npm ci` and `npm run build` with **Node 24.13.1** from `.node-version`, producing `dist/sw.js`. `npm run typecheck` reported **17 pre-existing diagnostics**, including imports of the removed `useMatrixClient` and access to `name` on an `UploadContent` value that can be a `Blob`. The port must not add diagnostics. Fix the baseline diagnostics separately before release; a successful build does not mean type checking passed.

## P0: Port Branch and Integration

- [x] Port Web Push in separate commits on a worktree based on upstream `9383ed07`. Use `git diff upstream/dev...dev` to review fork behavior rather than applying the diff directly or bulk cherry-picking old fork commits.
- [x] Retain upstream's `package.json`, lockfile, Node 24.13.1, TypeScript 6, and `neurone@0.0.9`. Do not restore `matrix-js-sdk`, legacy Slate, or the fork's old lockfile.
- [x] Keep the local pre-integration tag `rollback/dev-4.12.8-pre-v5` at `40f28dd1`. Merge upstream into the port branch first, resolve integration conflicts using the verified port, and merge into `dev` with a merge commit to preserve its history.
- [x] Preserve `.github/pull.yml` and the removal of eight upstream workflows. Do not restore automatic deployment. Keep the new upstream SPDX header workflow, which runs only when triggered manually.
- [ ] This integration was local only. Before updating remote `dev`, confirm that automatic upstream sync will not reintroduce conflicts. Keep build checks separate from deployment permissions.

## P0: Web Push Registration, Account Isolation, and Legacy Data

- [x] Add optional `pushNotificationDetails` to `config.json` and `useClientConfig.ts` without changing other upstream settings. Do not allow registration when the gateway configuration is missing or incomplete, or when browser APIs are unavailable. Other notification settings keep working.
- [x] Call `neurone`'s `getPushers` and `postPushersSet` through the current session's `ct.requestAuthJSON` and check the results. Show actual homeserver registration status and allow retries. Do not send an access token to the service worker to register push or reintroduce legacy `togglePush` messages.
- [x] Treat the browser subscription and Matrix pusher separately. Track registrations by browser scope and session (`homeserver`, `userId`, and `deviceId`). Register `p256dh` as the `pushkey`, provide `endpoint` and `auth`, and use `append: true`. Disabling push removes only the current account's exact `app_id`/`pushkey` pair with `kind: null`; it does not cancel the shared browser subscription.
- [x] Store the full MXID as `recipient` in `data.default_payload` and route by `(recipient, room_id, event_id)`. Automatically enter an account only when its `userId` matches exactly one signed-in session. Do not use a UUID mapping or guess from the sender, room, or active account. If no unique match exists, show the account picker. `pushNotificationDetails.clickRouting` defaults to on; setting it to `false` restores the standard account picker without disabling push delivery.
- [x] Reuse the 4.12.x browser subscription. A matching pusher already registered on the homeserver does not require another opt-in. If the old client temporarily removed its pusher while visible, restore it only for the recorded original account and device, with a previous explicit opt-in, granted permission, and matching endpoint, `p256dh`, and VAPID public key. Do not prompt for permission, create a subscription, or transfer legacy consent to another account.
- [x] Migrate `roomAvatars` to `roomListShowAvatar` and `useInAppNotifications` to `showNotifications` per account. Keep existing values, including `false`, and use defaults for missing preferences. Migrate legacy global preferences only when the original account is known and record that device's Web Push opt-in first. Normalize old fields in per-account records in place. Do not make `usePushNotifications` a new preference. Real in-place upgrades remain unverified.
- [x] Repair missing subscriptions and require confirmation before Recreate. Do not replace a subscription shared with another local account. Remove old push keys only after the new registration succeeds and keep failures for retry. Try to remove this account's pusher for the current browser on sign-out, but do not block sign-out if cleanup fails.
- [x] Keep the background notification switch and Repair under System. Restore standalone Danger Zone cards at the bottom of the settings page. Recreate and Reset All require confirmation. Reset All removes all pushers for the current account, including email and other devices, and reports partial failures. Verify on real accounts during acceptance testing.
- [x] Standardize the labels **Background Notifications**, **Desktop Notifications**, and **Email Notifications**. Match Danger Zone card and confirmation titles, explain that a reset also affects email and other devices, and avoid internal terms such as `pusher` in error messages. Use **Open Notification** on the grouped notification account picker.
- [x] Keep the pusher registered while background notifications are enabled. Do not add or remove it on visibility changes or restore the legacy `useAppVisibility` behavior.
- [x] Group background pushes for the same room and event when the previews match exactly. Update only alerts that are still visible. Store the recipients in `Notification.data` rather than an extra mapping. Keep alerts separate if identifiers are missing, previews differ, or the update cannot be serialized.
- [x] Keep registration stable and process each delivery path independently, without probing windows or waiting for the other path. Deduplicate by recipient, room ID, and event ID. If the service worker shows the alert first, the page does not show another popup or play a sound. If the page shows it first, the service worker silently updates the same tag. A visible page does not necessarily receive the event first.
- [x] Restore message bodies in **Desktop Notifications**. Show the sender and text, and support precise clicks only after matching a specific event in the current account's incremental sync and homeserver notification list. Count-only alerts stay generic and open the notification inbox without inventing an event ID. When push is available, the page does not show extra alerts for invitations or unmatched counts. A focused page already showing the room does not alert. **Notification Sound** controls page audio separately.
- [x] Preserve the visible notification behavior from `906afeeb` and `2d88dd04`: keep Sygnal's `events_only: true` and call `showNotification` for every push. Update an existing tag for duplicates rather than substituting a badge update. Use a visible fallback if identifiers are unreliable; never guess from counts or text. Neither delivery path shows the body of encrypted messages.

## P0: Notifications and Account Routing in the Upstream Service Worker

- [x] Retain upstream's media-session protocol and service-worker build configuration. Add independent `push` and `notificationclick` handlers using `event.waitUntil`. Do not restore the global session cache, push logging, `setSession`, `togglePush`, or `workbox-precaching`.
- [x] Show plain text for ordinary messages and sticker descriptions, show invitation details, and never show an encrypted message body. Fall back to a generic alert for unknown event types, invalid JSON, or missing preview content. Store only the notification type and validated routing data on the notification, without bodies or credentials. Omit `format: event_id_only` and keep `events_only: true`; a received count-only payload can still show a generic alert.
- [x] For notifications without recipient information, open or focus the standard account picker within the service worker's scope. Do not guess the recipient. Built service-worker tests cover opening and focusing; routing from real system notifications still needs acceptance testing.
- [x] On a warm start, navigate only in a window for the target account. On a cold start, pass the target to the account picker using a short-lived, one-time IndexedDB record. After account selection and `ClientRoot` initial sync, use `useRoomNavigate` to open the room or event, or route to the invitation or notification inbox. Retain upstream context loading in `RoomTimeline`, `useJumpHandlers`, and `ThreadTimeline`; do not restore old SDK APIs.
- [x] Grouped clicks list only accounts that received the notification and are still signed in. Open the sole remaining recipient directly, or fall back to the standard picker if none match.
- [x] Keep read-only compatibility for `/to/<roomId>/<eventId>` links and legacy ordinary-message, sticker, and encrypted-message notifications left in the OS notification center. Open directly only when exactly one account is signed in. With multiple accounts, ask the user to choose instead of guessing from the most recently used account or the sender. Use the new room and event navigation after selection. Disabling precise routing for new pushes does not affect legacy clicks.
- [x] Use room and thread counts from `roomToNotificationsAtom` for the site-wide app badge. Show only the most recently used account's unread notification count. Clear it at zero; unsupported or denied badge APIs do not affect the app.
- [x] After sync, clear only the account's older message notifications when raw room and thread unread counts reach zero. Silently remove that account from grouped alerts without disturbing other recipients. Do not use UI counts affected by mutes. Leave invitations, unattributed legacy alerts, and notifications shown after the sync response alone.

## P1: Remaining Fork Behavior

- [x] **Rooms:** Reuse upstream's `roomListShowAvatar`. In `src/app/features/add-existing/AddExisting.tsx`, use `roomToParentsAtom` and `getRoomName` to show direct parent spaces only. Fall back to the ID if a parent cannot be identified. Truncate the parent list on narrow screens without crowding out the room name.
- [x] **Presence:** Store the time a sync event arrived and compute the absolute last-active time by subtracting a valid age in milliseconds. Do not guess for old records lacking a receipt timestamp. Retain upstream's status message and show **Last seen** on the user card only for non-online users with a valid time. Use `getStatus` when local presence is missing or the cache uses the old format. Scope the cache by homeserver, account, device, and target user. Do not invent presence if the server rejects the query or fetch it for every member in a list. On the next `/sync`, use `set_presence` to report `online` while focused and `unavailable` otherwise; do not overwrite custom status messages.
- [x] **PWA:** Restore `orientation: "any"` in the manifest and retain upstream's theme background on `<html>`. Keep automatic service-worker activation and the media protocol. Ask the user to refresh only after a new worker replaces an existing controller. Do not prompt on first install or reload if declined. Honor the old prompt opt-out.
- [x] **Sygnal deployment docs:** Add [`docs/sygnal-setup.md`](../sygnal-setup.md) and standalone examples. Verify the sample app ID, notify path, and published image `matrixdotorg/sygnal:v0.17.0`. Document how to compare the deployed VAPID public key without reading or changing the live private key. Replace the old custom-image setup. The new examples never use `COPY .env` and mount the private key read-only at runtime.

## P2: Integration and Acceptance Testing

The remaining acceptance checklist is in the [root `TASKS.md`](../../TASKS.md).

### Release Checks

- [ ] Follow the [release and rollback rules](../../AGENTS.md#release-and-rollback-rules) for build checks, isolated acceptance testing, and a limited rollout. Resolve the 17 pre-existing upstream TypeScript diagnostics before release.
- [ ] Prepare a 5.x rollback build and rehearse disabling Web Push and removing pushers. If planning a direct downgrade to 4.12.8, verify legacy sessions and settings and document how to sign in and subscribe again if needed.

### Completed Verification

#### Initial Automated Checks (`29d37960`)

- [x] Built for production on Node 24.13.1. Ran `node --test tests/web-push*.test.mjs`: **14 tests** passed. Coverage included configuration, matching legacy subscriptions, pusher registration and removal, safe recreation and retained failures, previews, and click fallbacks in the built worker.
- [x] ESLint, Prettier, and `git diff --check` passed for the changes. Type checking still reported the same 17 upstream diagnostics and did not pass.

#### Local Click Routing and Grouping (`bec00545`)

- [x] The production build and **20 Web Push tests** passed with no new type diagnostics. Built-worker simulations verified concurrent grouping and cases that must stay separate. An isolated Chromium profile with mock sessions verified the cold-start picker, listing only actual recipients, opening the sole remaining recipient directly, and using a custom hash basename. System UI and sounds, live Sygnal passthrough, and navigation to real Matrix events and threads still needed acceptance testing.

#### Local Settings Migration (`f42623b9`)

- [x] The production build and **29 tests** passed with no new type diagnostics. The built app in isolated Chromium with simulated 4.12.x storage migrated preferences only to the original account, preserved explicit `false`, recorded Web Push opt-in before clearing global settings, and did not repeat the migration on reload. No real homeserver was involved.

#### Local Foreground and Background Notifications, Badges, and Cleanup (`642e4a61`)

- [x] The production build and **38 tests** passed. Worker simulations covered delivery order, concurrency, account isolation, silent updates for duplicates, and no window probing during delivery. Tests also covered badge ownership, room and thread counts reaching zero, and removing only the read recipient from a grouped alert. The live gateway, installed PWA badges, system notifications, and `userVisibleOnly` behavior still needed acceptance testing.

#### Local Legacy Notification Links and Clicks

- [x] The production build and **43 tests** passed. Isolated Chromium with mock sessions verified browser-history and hash routing, subdirectories, single-account direct navigation, multiple-account selection, and inbox fallback for inaccessible rooms. Simulating an old notification click in the new worker verified the one-time IndexedDB handoff to the picker. Handoff from real system notifications during an upgrade still needed verification.

#### Automated Presence Checks (`717290b2`)

- [x] The production build, **23 tests** (`node --test tests/*.test.mjs`), and formatting checks passed. ESLint reported no new issues, and type diagnostics matched the baseline. New tests covered focus-to-presence mapping, last-active timestamp calculation, and missing or invalid times.

#### Local P1 Verification (`f4204fc2`)

- [x] The production build and **46 tests** passed with no new type diagnostics. Isolated Chromium with simulated Matrix sessions verified multiple parent spaces, same-name rooms, and truncation at narrow widths in Add Existing. Real service-worker script updates verified no prompt on first install, accepting or declining a reload, and authenticated media access before and after reload. The manifest and upstream `<html>` theme background were also checked.
- [x] The Sygnal sample passed `docker compose config --quiet`. The official image tag and configuration entry point were confirmed. The example containers were not started, and the existing gateway was not changed.

#### Manual Tests with the Existing Sygnal Gateway

- [x] The browser subscribed, received background push, and displayed ordinary message bodies.
- [x] Sticker descriptions displayed correctly. Initially, the receiving homeserver's push rules did not match unencrypted `m.sticker` events. Adjusting those rules fixed delivery without changing the client. This test did not include sticker image previews.

References: [Matrix Pushers API](https://spec.matrix.org/latest/client-server-api/#post_matrixclientv3pushersset) · [Matrix Push Gateway API](https://spec.matrix.org/latest/push-gateway-api/) · [Matrix Presence and Sync](https://spec.matrix.org/latest/client-server-api/#presence) · [Sygnal Web Push implementation](https://github.com/element-hq/sygnal/blob/main/sygnal/webpushpushkin.py).
