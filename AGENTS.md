# Cinny Fork Maintenance Guide

This repository is `krishukr/cinny`, a fork of `cinnyapp/cinny`. Both use `dev` as their development branch. Preserve the fork behavior below when syncing with upstream. Prefer equivalent upstream implementations over maintaining parallel code. For development and build instructions, see [`HACKING.md`](HACKING.md).

## Fork Behavior

### Web Push and Notifications

- Background notifications use browser Web Push, a service worker, and a self-hosted Sygnal gateway. Set the gateway URL, VAPID public key, and app ID under `pushNotificationDetails` in [`config.json`](config.json). See the [Sygnal setup guide](docs/sygnal-setup.md). Never commit the VAPID private key or a deployment `.env` file.
- **Web Push is still a work in progress.** Merging into `dev` does not mean it has passed live acceptance testing or is ready to release. See [`TASKS.md`](TASKS.md) for the acceptance checklist and [`docs/web-push.md`](docs/web-push.md) for implementation and testing details.
- Configure background Web Push and desktop notifications separately. Keep push registrations stable; do not toggle them based on page visibility. Both delivery paths operate independently and deduplicate by recipient account, room, and event when reliable identifiers are available. Every received push must still create or update a visible notification. Show text for ordinary messages and stickers, but never show encrypted message bodies.
- Clicking a message notification should open the room and event in the confirmed recipient's account. Never infer the recipient from the sender, the room, or the most recently used account. Legacy `/to/…` links and old message notifications skip account selection only if exactly one account is signed in. Test warm starts, cold starts, and navigation after sync. Clear read notifications per account; the app badge reflects only the most recently used account.
- Repairing or recreating a browser subscription must not disrupt subscriptions shared with other accounts. Reset All removes every pusher registered on the current account's homeserver, including email and other devices.
- Main entry points: [`src/sw.ts`](src/sw.ts), [`src/push/`](src/push/), [`src/app/features/settings/notifications/`](src/app/features/settings/notifications/), and [`WebPushClickNavigation.tsx`](src/app/pages/client/WebPushClickNavigation.tsx).

### Rooms and Presence

- Room avatars appear in Home, space sidebars, Search, Add Existing, and the mutual rooms list in user profiles. Add Existing also shows the room's parent spaces to distinguish rooms with the same name. Upstream 5.x already provides a room-avatar setting and activity-based sorting; do not add a second avatar setting.
- Show **Last seen** only if the user is not online and a valid timestamp is available. Report `online` while the local window is focused and `unavailable` when it loses focus. If local presence is missing, try to fetch it from the homeserver. Do not treat missing timestamps as valid. See [`useUserPresence.ts`](src/app/hooks/useUserPresence.ts), [`Presence.tsx`](src/app/components/presence/Presence.tsx), and [`ClientNonUIFeatures.tsx`](src/app/pages/client/ClientNonUIFeatures.tsx).

### PWA and Upstream Sync

- [`public/manifest.json`](public/manifest.json) allows portrait and landscape orientations. [`src/index.tsx`](src/index.tsx) prompts users to refresh when a new service worker replaces an existing controller.
- [`.github/pull.yml`](.github/pull.yml) configures synchronization from `cinnyapp:dev` to the fork's `dev`. The fork removed several upstream CI workflows, including PR builds and deployments, CLA, PR title checks, and production deployment. Do not restore them inadvertently.
- `dev` now uses Cinny 5.x and `neurone`. When syncing with upstream, preserve its multi-account sessions, routing, timelines, and service-worker media authentication. Verify subscription ownership, notification navigation, and data migration when upgrading from older versions; resolving merge conflicts alone is not enough.
- Use `git diff upstream/dev...HEAD` to see the fork's changes since the common ancestor. Use `git diff upstream/dev HEAD` to compare the current trees. The latter also includes later upstream changes; not every difference is a fork feature.

## Release and Rollback Rules

- Before releasing, pass `npm ci`, `npm run typecheck`, `npm run lint`, and `npm run build`. A successful build does not substitute for type checking.
- For releases involving Web Push, test on an isolated domain with test accounts and the existing Sygnal gateway. Roll out to a small group only after acceptance tests pass.
- Prepare a known-good frontend build before release. Rehearse rollback within the same version line first. Hiding the Web Push settings does not stop existing registrations; remove the affected Web Push pushers and verify that delivery has stopped.
- If the release migrates local data such as sessions or settings, do not assume redeploying the old frontend restores it. Verify cross-version downgrades in an isolated browser profile. If existing state cannot be reused, document how to sign in and subscribe again.
